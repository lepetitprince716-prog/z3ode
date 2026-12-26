import Cocoa
import UserNotifications
import WebKit

final class Server {
    struct Endpoint: Codable { let port: Int; let token: String }

    private let state = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/Herdr Desktop")

    /// Reuses the server that stayed behind for a running agent, or starts one.
    func connect(_ ready: @escaping (Endpoint) -> Void) {
        guard let data = try? Data(contentsOf: state.appendingPathComponent("endpoint.json")),
              let known = try? JSONDecoder().decode(Endpoint.self, from: data)
        else { return launch(ready) }
        var request = URLRequest(url: URL(string: "http://127.0.0.1:\(known.port)/alive?token=\(known.token)")!)
        request.timeoutInterval = 2
        URLSession.shared.dataTask(with: request) { _, response, _ in
            DispatchQueue.main.async {
                if (response as? HTTPURLResponse)?.statusCode == 204 { ready(known) } else { self.launch(ready) }
            }
        }.resume()
    }

    private func launch(_ ready: @escaping (Endpoint) -> Void) {
        let resources = Bundle.main.resourceURL!
        let token = UUID().uuidString
        let process = Process()
        let output = Pipe()
        // A GUI app starts without the login shell's PATH and proxy settings, which the agent CLIs need.
        process.executableURL = URL(fileURLWithPath: "/bin/zsh")
        process.arguments = ["-l", "-i", "-c", "exec \"$0\"", resources.appendingPathComponent("herdr-desktop-server").path]
        process.environment = ProcessInfo.processInfo.environment.merging([
            "HERDR_DESKTOP_TOKEN": token,
            "HERDR_DESKTOP_WEB": resources.appendingPathComponent("web").path,
        ]) { $1 }
        process.currentDirectoryURL = FileManager.default.homeDirectoryForCurrentUser
        process.standardInput = FileHandle.nullDevice
        process.standardOutput = output
        process.standardError = FileHandle.nullDevice
        var buffer = ""
        output.fileHandleForReading.readabilityHandler = { handle in
            buffer += String(decoding: handle.availableData, as: UTF8.self)
            guard let match = buffer.firstMatch(of: /READY (\d+)\n/), let port = Int(match.1) else { return }
            handle.readabilityHandler = nil
            DispatchQueue.main.async { ready(Endpoint(port: port, token: token)) }
        }
        do { try process.run() } catch { NSAlert(error: error).runModal() }
    }
}

final class App: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandlerWithReply, UNUserNotificationCenterDelegate {
    private let server = Server()
    private var window: NSWindow!
    private var web: DropWebView!
    private lazy var dictation = Dictation { [unowned self] in tell($0) }

    func applicationDidFinishLaunching(_: Notification) {
        NSApp.mainMenu = menu()
        buildWindow()
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        center.requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in }
        connect()
    }

    private func connect() {
        server.connect { [unowned self] endpoint in
            web.load(URLRequest(url: URL(string: "http://127.0.0.1:\(endpoint.port)/#token=\(endpoint.token)")!))
        }
    }

    private func buildWindow() {
        window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1240, height: 820),
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered, defer: false
        )
        window.title = "Herdr"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.toolbar = NSToolbar()
        window.toolbarStyle = .unified
        window.minSize = NSSize(width: 720, height: 480)
        window.isReleasedWhenClosed = false
        window.delegate = self

        let configuration = WKWebViewConfiguration()
        configuration.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "native")
        web = DropWebView(frame: .zero, configuration: configuration)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.isInspectable = true
        web.setValue(false, forKey: "drawsBackground")

        let backdrop = NSVisualEffectView()
        backdrop.material = .sidebar
        backdrop.blendingMode = .behindWindow
        window.contentView = backdrop
        web.autoresizingMask = [.width, .height]
        web.frame = backdrop.bounds
        backdrop.addSubview(web)

        window.center()
        window.setFrameAutosaveName("main")
        window.makeKeyAndOrderFront(nil)
        NSApp.activate()
    }

    func applicationShouldTerminateAfterLastWindowClosed(_: NSApplication) -> Bool { false }
    func applicationShouldHandleReopen(_: NSApplication, hasVisibleWindows: Bool) -> Bool {
        window.makeKeyAndOrderFront(nil)
        return true
    }

    func userContentController(_: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        let body = message.body as? [String: Any] ?? [:]
        switch body["type"] as? String {
        case "drag":
            if let event = NSApp.currentEvent { window.performDrag(with: event) }
        case "zoom":
            window.performZoom(nil)
        case "open":
            if let text = body["url"] as? String, let url = URL(string: text), ["http", "https", "mailto"].contains(url.scheme) { NSWorkspace.shared.open(url) }
        case "badge":
            let count = body["count"] as? Int ?? 0
            NSApp.dockTile.badgeLabel = count > 0 ? String(count) : nil
        case "notify":
            let content = UNMutableNotificationContent()
            content.title = body["title"] as? String ?? ""
            content.body = body["body"] as? String ?? ""
            content.sound = .default
            let key = body["key"] as? String ?? ""
            content.userInfo = ["key": key]
            UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: key, content: content, trigger: nil))
        case "serverLost":
            connect()
        case "microphone":
            Task { @MainActor in replyHandler(await Dictation.allowMicrophone(), nil) }
            return
        case "dictate":
            switch body["action"] as? String {
            case "start": dictation.start(language: body["language"] as? String ?? "zh-CN", words: body["words"] as? [String] ?? [])
            case "stop": dictation.stop()
            default: dictation.cancel()
            }
        case "paste":
            return replyHandler(Attachments.read(.general), nil)
        case "pickFiles":
            let panel = NSOpenPanel()
            panel.canChooseDirectories = true
            panel.allowsMultipleSelection = true
            panel.beginSheetModal(for: window) { replyHandler($0 == .OK ? panel.urls.map(Attachments.describe) : [], nil) }
            return
        case "pickFolder":
            let panel = NSOpenPanel()
            panel.canChooseDirectories = true
            panel.canChooseFiles = false
            panel.canCreateDirectories = true
            panel.beginSheetModal(for: window) { replyHandler($0 == .OK ? panel.url?.path : NSNull(), nil) }
            return
        default:
            break
        }
        replyHandler(NSNull(), nil)
    }

    func webView(_: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame _: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.beginSheetModal(for: window) { completionHandler($0 == .OK ? panel.urls : nil) }
    }

    func webView(_: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(action.request.url?.host == "127.0.0.1" || action.request.url?.scheme == "about" ? .allow : .cancel)
    }

    func webViewWebContentProcessDidTerminate(_ web: WKWebView) { web.reload() }

    func userNotificationCenter(_: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
        let key = response.notification.request.content.userInfo["key"] as? String ?? ""
        window.makeKeyAndOrderFront(nil)
        NSApp.activate()
        web.callAsyncJavaScript("window.herdrOpen?.(key)", arguments: ["key": key], in: nil, in: .page)
        done()
    }

    private func tell(_ event: Dictation.Event) {
        let (state, text, error): (String, String, String) = switch event {
        case .starting: ("starting", "", "")
        case let .listening(text): ("listening", text, "")
        case let .finishing(text): ("finishing", text, "")
        case let .done(text): ("done", text, "")
        case let .failed(error): ("failed", "", error)
        }
        web.callAsyncJavaScript("window.herdrDictation?.(event)", arguments: ["event": ["state": state, "text": text, "error": error]], in: nil, in: .page)
    }

    @objc private func reload() { web.reload() }

    @objc private func closePaneOrWindow() {
        web.evaluateJavaScript("window.herdrClosePane?.() ?? false") { [unowned self] closed, _ in
            if closed as? Bool != true { window.performClose(nil) }
        }
    }

    private func menu() -> NSMenu {
        func submenu(_ title: String, _ items: [NSMenuItem]) -> NSMenuItem {
            let menu = NSMenu(title: title)
            menu.items = items
            let item = NSMenuItem()
            item.submenu = menu
            return item
        }
        func item(_ title: String, _ action: Selector, _ key: String, _ modifiers: NSEvent.ModifierFlags = .command) -> NSMenuItem {
            let item = NSMenuItem(title: title, action: action, keyEquivalent: key)
            item.keyEquivalentModifierMask = modifiers
            return item
        }
        let main = NSMenu()
        main.items = [
            submenu("Herdr", [
                item("隐藏 Herdr", #selector(NSApplication.hide(_:)), "h"),
                item("退出 Herdr", #selector(NSApplication.terminate(_:)), "q"),
            ]),
            submenu("编辑", [
                item("撤销", Selector(("undo:")), "z"),
                item("重做", Selector(("redo:")), "z", [.command, .shift]),
                item("剪切", #selector(NSText.cut(_:)), "x"),
                item("拷贝", #selector(NSText.copy(_:)), "c"),
                item("粘贴", #selector(NSText.paste(_:)), "v"),
                item("全选", #selector(NSText.selectAll(_:)), "a"),
            ]),
            submenu("窗口", [
                item("重新载入", #selector(reload), "r"),
                item("最小化", #selector(NSWindow.performMiniaturize(_:)), "m"),
                item("关闭", #selector(closePaneOrWindow), "w"),
                item("进入全屏", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control]),
            ]),
        ]
        return main
    }
}

let app = NSApplication.shared
let delegate = App()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
