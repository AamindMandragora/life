import SwiftUI
import WebKit
import WidgetKit

// The app is Life itself in a web view, signed in with your key. Life's Settings → iPhone → "Connect the app"
// opens lifeapp://connect?server=…&key=…, which saves both for the widget and signs the web view in.
@main
struct LifeApp: App {
    @State private var url = LifeApp.home()
    @State private var note: String?

    static func home(signIn: Bool = false) -> URL {
        let base = Shared.server.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        if signIn, !Shared.key.isEmpty, let u = URL(string: base + "/#/?token=" + Shared.key) { return u }
        return URL(string: base + "/#/") ?? URL(string: Shared.defaultServer)!
    }

    var body: some Scene {
        WindowGroup {
            ZStack(alignment: .bottom) {
                WebView(url: url, onConnect: connect)
                    .ignoresSafeArea(edges: .bottom)
                if let note {
                    Text(note)
                        .font(.footnote.weight(.semibold))
                        .padding(.horizontal, 16).padding(.vertical, 10)
                        .background(Color.black).foregroundColor(.white)
                        .padding(.bottom, 40)
                        .transition(.opacity)
                }
            }
            .onOpenURL(perform: connect)
        }
    }

    private func connect(_ link: URL) {
        // A widget tap: lifeapp://open?path=/t/school opens that page.
        if link.scheme == "lifeapp", link.host == "open" {
            let path = URLComponents(url: link, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "path" })?.value ?? "/"
            let base = Shared.server.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
            if let u = URL(string: base + "/#" + (path.hasPrefix("/") ? path : "/" + path)) { url = u }
            return
        }
        guard link.scheme == "lifeapp", link.host == "connect",
              let q = URLComponents(url: link, resolvingAgainstBaseURL: false)?.queryItems else { return }
        if let s = q.first(where: { $0.name == "server" })?.value, !s.isEmpty { Shared.server = s }
        if let k = q.first(where: { $0.name == "key" })?.value, !k.isEmpty { Shared.key = k }
        WidgetCenter.shared.reloadAllTimelines()
        url = LifeApp.home(signIn: true)
        withAnimation { note = Shared.group == nil ? "Signed in, but the widgets can't see it: this copy has no app group. Tell Claude." : "Connected. Add the Life widgets from your home screen." }
        DispatchQueue.main.asyncAfter(deadline: .now() + 4) { withAnimation { note = nil } }
    }
}

struct WebView: UIViewRepresentable {
    let url: URL
    let onConnect: (URL) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(onConnect: onConnect) }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = context.coordinator
        view.uiDelegate = context.coordinator
        view.allowsBackForwardNavigationGestures = true
        view.load(URLRequest(url: url))
        context.coordinator.loaded = url
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {
        if context.coordinator.loaded != url {
            context.coordinator.loaded = url
            view.load(URLRequest(url: url))
        }
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
        let onConnect: (URL) -> Void
        var loaded: URL?
        init(onConnect: @escaping (URL) -> Void) { self.onConnect = onConnect }

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard let target = action.request.url else { return decisionHandler(.allow) }
            if target.scheme == "lifeapp" { onConnect(target); return decisionHandler(.cancel) }
            // Links to other sites (and Google sign-in) open in Safari; Life stays in the app.
            let home = URL(string: Shared.server)?.host
            if action.navigationType == .linkActivated, target.host != home {
                UIApplication.shared.open(target)
                return decisionHandler(.cancel)
            }
            decisionHandler(.allow)
        }

        // Without these, alert() does nothing and confirm()/prompt() always answer "no" in a web view.
        private func present(_ a: UIAlertController) {
            let root = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first?.rootViewController
            var top = root; while let p = top?.presentedViewController { top = p }
            top?.present(a, animated: true)
        }
        func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
            let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
            a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
            present(a)
        }
        func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
            let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
            a.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
            a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
            present(a)
        }
        func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
            let a = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
            a.addTextField { $0.text = defaultText }
            a.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(nil) })
            a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(a.textFields?.first?.text) })
            present(a)
        }
    }
}
