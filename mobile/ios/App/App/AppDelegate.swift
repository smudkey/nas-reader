import UIKit
import Capacitor
import WebKit
import CoreFoundation
import CryptoKit

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // Override point for customization after application launch.
        return true
    }

    func applicationWillResignActive(_ application: UIApplication) {
        // Sent when the application is about to move from active to inactive state. This can occur for certain types of temporary interruptions (such as an incoming phone call or SMS message) or when the user quits the application and it begins the transition to the background state.
        // Use this method to pause ongoing tasks, disable timers, and invalidate graphics rendering callbacks. Games should use this method to pause the game.
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        // Use this method to release shared resources, save user data, invalidate timers, and store enough application state information to restore your application to its current state in case it is terminated later.
        // If your application supports background execution, this method is called instead of applicationWillTerminate: when the user quits.
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
        // Called as part of the transition from the background to the active state; here you can undo many of the changes made on entering the background.
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        // Restart any tasks that were paused (or not yet started) while the application was inactive. If the application was previously in the background, optionally refresh the user interface.
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate. Save data if appropriate. See also applicationDidEnterBackground:.
    }

    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        // Called when the app was launched with a url. Feel free to add additional processing here,
        // but if you want the App API to support tracking app url opens, make sure to keep this call
        return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
    }

    func application(_ application: UIApplication, continue userActivity: NSUserActivity, restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        // Called when the app was launched with an activity, including Universal Links.
        // Feel free to add additional processing here, but if you want the App API to support
        // tracking app url opens, make sure to keep this call
        return ApplicationDelegateProxy.shared.application(application, continue: userActivity, restorationHandler: restorationHandler)
    }

}

final class NasConnectViewController: CAPBridgeViewController {
    private var readingFullscreen = false
    private var readingAwake = false
    override var prefersStatusBarHidden: Bool { readingFullscreen }
    override var prefersHomeIndicatorAutoHidden: Bool { readingFullscreen }
    func setReadingFullscreen(_ value: Bool) {
        guard readingFullscreen != value else { return }
        readingFullscreen = value
        setNeedsStatusBarAppearanceUpdate()
        setNeedsUpdateOfHomeIndicatorAutoHidden()
    }
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(NasReaderPlugin())
    }
    func setReadingAwake(_ value: Bool) {
        guard readingAwake != value, !value || viewIfLoaded?.window != nil else { return }
        readingAwake = value
        UIApplication.shared.isIdleTimerDisabled = value
    }
    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        setReadingAwake(false)
    }
}

private enum NasOrigin {
    static func parse(_ value: String, allowHTTP: Bool) -> URL? {
        let pattern = #"\Ahttps?://(?:\[[a-fA-F0-9:.]+\]|[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*)(?::[0-9]{1,5})?/?\z"#
        guard value.range(of: pattern, options: .regularExpression) != nil,
              var parts = URLComponents(string: value),
              let scheme = parts.scheme,
              let host = parts.host?.lowercased(),
              !host.isEmpty else { return nil }
        if let port = parts.port, !(1...65535).contains(port) { return nil }
        if scheme == "http" {
            guard allowHTTP else { return nil }
            let octets = host.split(separator: ".", omittingEmptySubsequences: false)
            let numbers = octets.compactMap { part -> Int? in
                guard let n = Int(part), (0...255).contains(n), String(n) == String(part) else { return nil }
                return n
            }
            guard octets.count == 4, numbers.count == 4 else { return nil }
            let a = numbers[0], b = numbers[1]
            guard a == 10 || (a == 172 && (16...31).contains(b)) || (a == 192 && b == 168) else { return nil }
        }
        if parts.port == defaultPort(scheme) { parts.port = nil }
        parts.path = ""
        return parts.url
    }

    static func matches(_ origin: URL, _ other: URL) -> Bool {
        origin.scheme?.lowercased() == other.scheme?.lowercased() &&
        origin.host?.lowercased() == other.host?.lowercased() &&
        (origin.port ?? defaultPort(origin.scheme)) == (other.port ?? defaultPort(other.scheme)) &&
        other.user == nil && other.password == nil
    }
    private static func defaultPort(_ scheme: String?) -> Int { scheme == "https" ? 443 : 80 }
}

@objc(NasReaderPlugin)
final class NasReaderPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "NasReaderPlugin"
    let jsName = "NasReader"
    let pluginMethods = [
        CAPPluginMethod(name: "connect", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getProfile", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "saveProfile", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "loginNas", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openOnlineBook", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "offlineRequest", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "downloadOffline", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "removeOffline", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setReadingFullscreen", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setReadingKeepScreenOn", returnType: CAPPluginReturnPromise)
    ]
    private var connecting = false // Accessed on the main queue.

    @objc func setReadingFullscreen(_ call: CAPPluginCall) {
        let fullscreen = call.getBool("fullscreen") ?? false
        DispatchQueue.main.async {
            (self.bridge?.viewController as? NasConnectViewController)?.setReadingFullscreen(fullscreen)
            call.resolve()
        }
    }

    @objc func setReadingKeepScreenOn(_ call: CAPPluginCall) {
        let enabled = call.getBool("enabled") ?? false
        DispatchQueue.main.async {
            (self.bridge?.viewController as? NasConnectViewController)?.setReadingAwake(enabled)
            call.resolve()
        }
    }

    @objc func getProfile(_ call: CAPPluginCall) {
        call.resolve(["origin": UserDefaults.standard.string(forKey: "nasReaderOrigin") ?? ""])
    }

    @objc func saveProfile(_ call: CAPPluginCall) {
        guard let origin = NasOrigin.parse(call.getString("origin") ?? "", allowHTTP: call.getBool("allowHttp") ?? false) else {
            call.reject("书库地址无效。HTTP 仅可用于你确认过的私有局域网 IPv4 地址。")
            return
        }
        UserDefaults.standard.set(origin.absoluteString, forKey: "nasReaderOrigin")
        call.resolve()
    }

    @objc func loginNas(_ call: CAPPluginCall) {
        guard let origin = NasOrigin.parse(call.getString("origin") ?? "", allowHTTP: call.getBool("allowHttp") ?? false) else {
            call.reject("书库地址无效。HTTP 仅可用于你确认过的私有局域网 IPv4 地址。")
            return
        }
        let username = call.getString("username") ?? "admin"
        let password = call.getString("password") ?? ""
        guard password.utf16.count <= 4096 else { call.reject("密码过长。", "400"); return }
        if password.isEmpty {
            runOffline(call, path: "/api/mobile/identity", authenticateOrigin: origin)
            return
        }
        NasProbe.start(origin: origin) { error in
            if let error = error { call.reject(error); return }
            do {
                try NasOfflineTransport.login(origin: origin, username: username, password: password) { result, detail, code in
                    guard let cookie = result?["cookie"] as? HTTPCookie else {
                        call.reject(detail ?? "暂时连不上 NAS，请检查连接后重试。", code ?? "network")
                        return
                    }
                    DispatchQueue.main.async {
                        WKWebsiteDataStore.default().httpCookieStore.setCookie(cookie) {
                            self.runOffline(call, path: "/api/mobile/identity", authenticateOrigin: origin)
                        }
                    }
                }
            } catch { call.reject("无法登录 NAS，请检查书库地址。", "response") }
        }
    }

    @objc func openOnlineBook(_ call: CAPPluginCall) {
        let book = call.getString("book") ?? "", version = call.getString("version") ?? ""
        let origin = call.getString("origin") ?? ""
        guard NasOfflineTransport.id(book), NasOfflineTransport.id(version),
              origin == UserDefaults.standard.string(forKey: "nasReaderOrigin") else {
            call.reject("图书或 NAS 地址已变化，请刷新书库。")
            return
        }
        var query = call.getBool("restart") == true ? "?restart=1" : ""
        if let passage = call.getString("passage"),
           passage.range(of: #"\Anote=[a-zA-Z0-9_-]{1,80}\z"#, options: .regularExpression) != nil || passage.range(of: #"\Asection=[0-9]{1,7}&hit=[0-9]{1,9}\.[0-9]{1,9}\.[0-9]{1,3}\z"#, options: .regularExpression) != nil {
            query = "?" + passage
        }
        openReader(call, address: origin, allowHTTP: origin.hasPrefix("http://"), path: "/#/read/" + book + "/" + version + query)
    }

    @objc func offlineRequest(_ call: CAPPluginCall) {
        let path = call.getString("path") ?? ""
        let isShelfOrder = path.range(of: #"\A/api/shelves/[0-9a-f]{32}/books/order\z"#, options: .regularExpression) != nil
        let isBookMetadata = path.range(of: #"\A/api/books/[0-9a-f]{32}\z"#, options: .regularExpression) != nil
        let isShelfMembership = path.range(of: #"\A/api/shelves/[0-9a-f]{32}/books(?:/remove)?\z"#, options: .regularExpression) != nil
        let isBookCover = path.range(of: #"\A/api/mobile/cover/[0-9a-f]{32}\z"#, options: .regularExpression) != nil
        if isShelfOrder || isBookMetadata || isShelfMembership || isBookCover || ["/api/catalog/messages", "/api/catalog/layout", "/api/catalog/home", "/api/catalog/notes", "/api/search/text", "/api/smart-shelves", "/api/catalog/pick", "/api/mobile/wishlist", "/api/mobile/sync", "/api/mobile/import", "/api/mobile/pdf-text", "/api/shelves"].contains(path), let body = call.getObject("body"),
           let data = try? JSONSerialization.data(withJSONObject: body), data.count <= 400_000 {
            runOffline(call, path: path, body: data, method: isBookMetadata ? "PATCH" : isShelfOrder ? "PUT" : "POST")
            return
        }
        let get = #"\A/api/(?:about|books|statistics\?(?:lifetime=true|start=[0-9]{4}-[0-9]{2}-[0-9]{2}&end=[0-9]{4}-[0-9]{2}-[0-9]{2})|catalog/summary|catalog/page\?index=true|catalog/page\?page=[0-9]+&size=[0-9]+(?:&scope=reading)?|shelves|preferences|mobile/identity|mobile/wishlist|mobile/(?:state|cover)/[0-9a-f]{32}|versions/[0-9a-f]{32}/content\?structure=true(?:&start=[0-9]+&limit=[0-9]+)?)\z"#
        guard path.range(of: get, options: .regularExpression) != nil, call.getObject("body") == nil else {
            call.reject("不支持此书库操作。", "400")
            return
        }
        runOffline(call, path: path)
    }

    @objc func downloadOffline(_ call: CAPPluginCall) {
        let library = call.getString("library") ?? "", version = call.getString("version") ?? ""
        let format = call.getString("format") ?? ""
        guard NasOfflineTransport.id(library), NasOfflineTransport.id(version), ["pdf", "epub"].contains(format) else {
            call.reject("文件版本无效。", "400")
            return
        }
        runOffline(call, path: "/api/versions/" + version + "/file" + (format == "pdf" ? "?original=true" : ""), fileSuffix: library + "_" + version + "." + format)
    }

    @objc func removeOffline(_ call: CAPPluginCall) {
        let key = call.getString("key") ?? ""
        guard key.range(of: #"\A[0-9a-f]{64}_[0-9a-f]{32}_[0-9a-f]{32}_[0-9a-f]{32}\.(pdf|epub)\z"#,
                        options: .regularExpression) != nil else { call.reject("文件不存在。", "404"); return }
        do {
            let file = try NasOfflineTransport.directory().appendingPathComponent(key)
            if FileManager.default.fileExists(atPath: file.path) { try FileManager.default.removeItem(at: file) }
            call.resolve()
        } catch { call.reject("暂时无法移除本机文件。", "storage") }
    }

    private func runOffline(_ call: CAPPluginCall, path: String, body: Data? = nil, method: String = "GET", fileSuffix: String? = nil, authenticateOrigin: URL? = nil) {
        let saved = UserDefaults.standard.string(forKey: "nasReaderOrigin") ?? ""
        guard let origin = authenticateOrigin ?? NasOrigin.parse(saved, allowHTTP: saved.hasPrefix("http://")),
              let endpoint = URL(string: path, relativeTo: origin)?.absoluteURL else {
            call.reject("请先连接 NAS 并登录书库。", "401")
            return
        }
        DispatchQueue.main.async {
            WKWebsiteDataStore.default().httpCookieStore.getAllCookies { cookies in
                let host = endpoint.host?.lowercased() ?? ""
                guard let session = cookies.first(where: { cookie in
                    let domain = cookie.domain.lowercased()
                    return cookie.name == "reader_session" && cookie.path == "/" &&
                        (domain == host || (domain.hasPrefix(".") && host.hasSuffix(domain))) &&
                        (!cookie.isSecure || endpoint.scheme == "https") &&
                        (cookie.expiresDate == nil || cookie.expiresDate! > Date()) &&
                        cookie.value.range(of: #"\A[A-Za-z0-9_-]{43}\z"#, options: .regularExpression) != nil
                }) else { call.reject("请先连接 NAS 并登录书库。", "401"); return }
                var request = URLRequest(url: endpoint)
                request.setValue("reader_session=" + session.value, forHTTPHeaderField: "Cookie")
                request.setValue("NASReader", forHTTPHeaderField: "X-Requested-With")
                if let body = body {
                    request.httpMethod = method
                    request.httpBody = body
                    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
                }
                request.setValue(fileSuffix == nil ? "application/json" : "identity",
                                 forHTTPHeaderField: fileSuffix == nil ? "Accept" : "Accept-Encoding")
                do {
                    var target: URL?
                    if let suffix = fileSuffix {
                        let hash = SHA256.hash(data: Data(saved.utf8)).map { String(format: "%02x", $0) }.joined()
                        let ext = (suffix as NSString).pathExtension
                        let stem = (suffix as NSString).deletingPathExtension
                        let fragment = UUID().uuidString.lowercased().replacingOccurrences(of: "-", with: "")
                        target = try NasOfflineTransport.directory().appendingPathComponent("\(hash)_\(stem)_\(fragment).\(ext)")
                    }
                    try NasOfflineTransport.start(request, target: target) { result, detail, code in
                        if let result = result {
                            if authenticateOrigin != nil {
                                UserDefaults.standard.set(origin.absoluteString, forKey: "nasReaderOrigin")
                                call.resolve()
                            } else { call.resolve(result) }
                        }
                        else { call.reject(detail ?? "暂时连不上 NAS，或无法读取所选文件。请联网后重试。", code ?? "network") }
                    }
                } catch { call.reject("暂时无法写入本机文件。", "storage") }
            }
        }
    }
    @objc func connect(_ call: CAPPluginCall) {
        guard call.getBool("tasks") == true else { call.reject("请在手机设置中登录 NAS。"); return }
        openReader(call, address: call.getString("origin") ?? "", allowHTTP: call.getBool("allowHttp") ?? false, path: "/#/settings/tasks")
    }
    private func openReader(_ call: CAPPluginCall, address: String, allowHTTP: Bool, path: String) {
        guard let origin = NasOrigin.parse(address, allowHTTP: allowHTTP) else {
            call.reject("书库地址无效。HTTP 仅可用于你确认过的私有局域网 IPv4 地址。")
            return
        }
        DispatchQueue.main.async {
            guard !self.connecting else { call.reject("正在连接书库。"); return }
            self.connecting = true
            NasProbe.start(origin: origin) { error in
                DispatchQueue.main.async {
                    self.connecting = false
                    if let error = error { call.reject(error); return }
                    guard let presenter = self.bridge?.viewController, presenter.presentedViewController == nil else {
                        call.reject("无法打开阅读窗口，请重试。")
                        return
                    }
                    let reader = NasWebViewController(origin: origin, path: path)
                    if path.hasPrefix("/#/read/"), let reading = call.getString("reading"), NasOfflineTransport.id(reading) {
                        reader.recordReading = { [weak self] value in
                            self?.notifyListeners("deviceReading", data: ["reading": reading, "payload": value])
                        }
                    }
                    reader.modalPresentationStyle = .fullScreen
                    UserDefaults.standard.set(origin.absoluteString, forKey: "nasReaderOrigin")
                    presenter.present(reader, animated: true) { call.resolve() }
                }
            }
        }
    }
}

private final class NasOfflineTransport: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    private let completion: ([String: Any]?, String?, String?) -> Void
    private let target: URL?
    private let temporary: URL?
    private let file: FileHandle?
    private let loginOrigin: URL?
    private var loginCookie: HTTPCookie?
    private var status = 0
    private var expected: Int64 = -1
    private var received: Int64 = 0
    private var buffer = Data()
    private var exceeded = false
    private var failedWrite = false

    static func id(_ value: String) -> Bool {
        value.range(of: #"\A[0-9a-f]{32}\z"#, options: .regularExpression) != nil
    }
    static func directory() throws -> URL {
        var folder = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                                appropriateFor: nil, create: true).appendingPathComponent("offline-books")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        var flags = URLResourceValues()
        flags.isExcludedFromBackup = true
        try folder.setResourceValues(flags)
        return folder
    }
    init(target: URL?, loginOrigin: URL?, completion: @escaping ([String: Any]?, String?, String?) -> Void) throws {
        self.target = target
        self.loginOrigin = loginOrigin
        self.completion = completion
        if let target = target {
            let temp = target.deletingPathExtension().appendingPathExtension("part")
            guard FileManager.default.createFile(atPath: temp.path, contents: nil) else { throw CocoaError(.fileWriteUnknown) }
            do { file = try FileHandle(forWritingTo: temp) }
            catch { try? FileManager.default.removeItem(at: temp); throw error }
            temporary = temp
        } else { temporary = nil; file = nil }
    }
    static func login(origin: URL, username: String, password: String, completion: @escaping ([String: Any]?, String?, String?) -> Void) throws {
        guard let endpoint = URL(string: "/api/auth/login", relativeTo: origin)?.absoluteURL else {
            completion(nil, "书库地址无效。", "400"); return
        }
        var request = URLRequest(url: endpoint)
        request.httpMethod = "POST"
        request.httpBody = try JSONSerialization.data(withJSONObject: ["username": username, "password": password])
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue("NASReader", forHTTPHeaderField: "X-Requested-With")
        try start(request, target: nil, loginOrigin: origin, completion: completion)
    }
    static func start(_ request: URLRequest, target: URL?, loginOrigin: URL? = nil, completion: @escaping ([String: Any]?, String?, String?) -> Void) throws {
        let isCover = request.url?.path.hasPrefix("/api/mobile/cover/") == true
        let coverRead = isCover && request.httpMethod == "GET"
        let delegate = try NasOfflineTransport(target: target, loginOrigin: loginOrigin, completion: completion)
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = isCover ? (coverRead ? 4 : 25) : 10
        config.timeoutIntervalForResource = loginOrigin != nil ? 20 : isCover ? (coverRead ? 8 : 30) : (target == nil ? 120 : 900)
        config.httpShouldSetCookies = false
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.urlCache = nil
        let session = URLSession(configuration: config, delegate: delegate, delegateQueue: nil)
        session.dataTask(with: request).resume()
    }
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if status == 200, let origin = loginOrigin, let http = response as? HTTPURLResponse,
           let header = http.value(forHTTPHeaderField: "Set-Cookie"),
           !header.lowercased().contains("domain=") {
            let candidates = HTTPCookie.cookies(withResponseHeaderFields: ["Set-Cookie": header], for: origin).filter {
                $0.name == "reader_session" && $0.isHTTPOnly && $0.path == "/" &&
                $0.domain.lowercased() == origin.host?.lowercased() &&
                (!$0.isSecure || origin.scheme == "https") &&
                $0.value.range(of: #"\A[A-Za-z0-9_-]{43}\z"#, options: .regularExpression) != nil
            }
            if candidates.count == 1 { loginCookie = candidates[0] }
        }
        expected = response.expectedContentLength
        if expected > limit(dataTask) { exceeded = true; completionHandler(.cancel) }
        else { completionHandler(.allow) }
    }
    private func limit(_ task: URLSessionDataTask) -> Int64 {
        if status != 200 || loginOrigin != nil { return 8192 }
        if task.originalRequest?.url?.path.hasPrefix("/api/mobile/cover/") == true { return 160_000 }
        return target == nil ? 48 * 1024 * 1024 : 300 * 1024 * 1024
    }
    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        received += Int64(data.count)
        if received > limit(dataTask) { exceeded = true; dataTask.cancel(); return }
        if status == 200, let file = file {
            do { try file.write(contentsOf: data) }
            catch { failedWrite = true; dataTask.cancel() }
        } else { buffer.append(data) }
    }
    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        defer {
            if let temporary = temporary { try? FileManager.default.removeItem(at: temporary) }
            session.finishTasksAndInvalidate()
        }
        try? file?.close()
        if status != 0 && status != 200 {
            let obj = (try? JSONSerialization.jsonObject(with: buffer)) as? [String: Any]
            completion(nil, obj?["detail"] as? String ?? "NAS 未完成操作（\(status)）。", String(status))
        } else if exceeded { completion(nil, "响应文件过大。", "413") }
        else if failedWrite { completion(nil, "暂时无法写入本机文件。", "storage") }
        else if error != nil { completion(nil, nil, nil) }
        else if loginOrigin != nil {
            let obj = (try? JSONSerialization.jsonObject(with: buffer)) as? [String: Any]
            if let cookie = loginCookie, obj?["ok"] as? Bool == true { completion(["cookie": cookie], nil, nil) }
            else { completion(nil, "NAS 返回的登录会话不可用，请检查地址或 HTTPS 设置。", "502") }
        } else if let target = target, let temporary = temporary {
            do {
                guard received > 0, expected < 0 || expected == received else { throw CocoaError(.fileReadCorruptFile) }
                try FileManager.default.moveItem(at: temporary, to: target)
                completion(["key": target.lastPathComponent, "uri": target.absoluteString, "bytes": received], nil, nil)
            } catch { completion(nil, "文件下载未完成，请重试。", "storage") }
        } else if let json = try? JSONSerialization.jsonObject(with: buffer, options: .fragmentsAllowed) {
            completion(["value": json], nil, nil)
        } else { completion(nil, "NAS 返回的内容格式异常。", "response") }
    }
}

private final class NasProbe: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    private static let limit = 8192
    private let completion: (String?) -> Void
    private var payload = Data()
    private var rejected = false

    private init(completion: @escaping (String?) -> Void) { self.completion = completion }

    static func start(origin: URL, completion: @escaping (String?) -> Void) {
        guard let endpoint = URL(string: "/api/auth/status", relativeTo: origin)?.absoluteURL else {
            completion("书库地址无效。")
            return
        }
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 5
        config.timeoutIntervalForResource = 10
        config.httpShouldSetCookies = false
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.urlCache = nil
        let session = URLSession(configuration: config, delegate: NasProbe(completion: completion), delegateQueue: nil)
        var request = URLRequest(url: endpoint)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        session.dataTask(with: request).resume()
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        rejected = true
        completionHandler(nil)
    }
    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode),
              http.expectedContentLength <= Int64(Self.limit) else {
            rejected = true
            completionHandler(.cancel)
            return
        }
        completionHandler(.allow)
    }
    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard payload.count + data.count <= Self.limit else {
            rejected = true
            dataTask.cancel()
            return
        }
        payload.append(data)
    }
    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        defer { session.finishTasksAndInvalidate() }
        if let error = error as? URLError, !rejected {
            switch error.code {
            case .appTransportSecurityRequiresSecureConnection:
                completion("系统不允许这个 HTTP 地址，请改用受信任的 HTTPS。")
            case .secureConnectionFailed, .serverCertificateHasBadDate, .serverCertificateUntrusted,
                 .serverCertificateHasUnknownRoot, .serverCertificateNotYetValid:
                completion("无法验证 HTTPS 证书，请检查证书是否受手机信任、是否与地址匹配。")
            default:
                completion("暂时连不上书库。请检查地址、网络及 iOS 的本地网络权限。")
            }
            return
        }
        guard error == nil, !rejected, let json = (try? JSONSerialization.jsonObject(with: payload)) as? [String: Any],
              let setup = json["needs_setup"] as? NSNumber, let auth = json["authenticated"] as? NSNumber,
              CFGetTypeID(setup) == CFBooleanGetTypeID(), CFGetTypeID(auth) == CFBooleanGetTypeID() else {
            completion("此地址没有返回 NAS 书库的状态，请检查端口或反向代理设置。")
            return
        }
        completion(nil)
    }
}

private final class NasReadingBarsHandler: NSObject, WKScriptMessageHandler {
    let update: (WKScriptMessage) -> Void
    init(update: @escaping (WKScriptMessage) -> Void) { self.update = update }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        update(message)
    }
}

private final class NasWebViewController: UIViewController, WKNavigationDelegate, WKUIDelegate {
    var recordReading: ((String) -> Void)?
    private let origin: URL
    private let path: String
    private var web: WKWebView!
    private let loading = UIActivityIndicatorView(style: .medium)
    private var readingFullscreen = false
    private var readingAwake = false
    override var prefersStatusBarHidden: Bool { readingFullscreen }
    override var prefersHomeIndicatorAutoHidden: Bool { readingFullscreen }
    private func setReadingFullscreen(_ value: Bool) {
        guard readingFullscreen != value else { return }
        readingFullscreen = value
        setNeedsStatusBarAppearanceUpdate()
        setNeedsUpdateOfHomeIndicatorAutoHidden()
    }
    private func setReadingAwake(_ value: Bool) {
        guard readingAwake != value, !value || viewIfLoaded?.window != nil else { return }
        readingAwake = value
        UIApplication.shared.isIdleTimerDisabled = value
    }
    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        setReadingAwake(false)
    }

    init(origin: URL, path: String) { self.origin = origin; self.path = path; super.init(nibName: nil, bundle: nil) }
    required init?(coder: NSCoder) { return nil }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor.systemBackground
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        if path == "/#/settings/tasks" {
            let tasks = NasReadingBarsHandler { [weak self] message in
                guard let self, message.frameInfo.isMainFrame,
                      let current = self.web?.url, NasOrigin.matches(self.origin, current),
                      current.fragment == "/settings/tasks", (message.body as? String) == "close" else { return }
                self.dismiss(animated: true)
            }
            configuration.userContentController.add(tasks, name: "NasTaskWindow")
        }
        if recordReading != nil {
            let handler = NasReadingBarsHandler { [weak self] message in
                guard let self, message.frameInfo.isMainFrame,
                      let url = message.frameInfo.request.url, NasOrigin.matches(self.origin, url),
                      let payload = message.body as? String, payload.utf16.count <= 300000 else { return }
                self.recordReading?(payload)
            }
            configuration.userContentController.add(handler, name: "NasDeviceReading")
        }
        let bars = NasReadingBarsHandler { [weak self] message in
            guard let self, message.frameInfo.isMainFrame,
                  let current = self.web?.url, NasOrigin.matches(self.origin, current),
                  let value = message.body as? Bool else { return }
            if !value || current.fragment?.range(of: #"^/read/[0-9a-f]{32}/[0-9a-f]{32}(?:\?.*)?$"#, options: .regularExpression) != nil {
                self.setReadingFullscreen(value)
            }
        }
        configuration.userContentController.add(bars, name: "NasReadingBars")
        let wake = NasReadingBarsHandler { [weak self] message in
            guard let self, message.frameInfo.isMainFrame,
                  let current = self.web?.url, NasOrigin.matches(self.origin, current),
                  let value = message.body as? Bool else { return }
            if !value || current.fragment?.range(of: #"^/read/[0-9a-f]{32}/[0-9a-f]{32}(?:\?.*)?$"#, options: .regularExpression) != nil {
                self.setReadingAwake(value)
            }
        }
        configuration.userContentController.add(wake, name: "NasReaderWake")
        if let source = Bundle.main.url(forResource: "nas-web-compat", withExtension: "js", subdirectory: "public"),
           let script = try? String(contentsOf: source, encoding: .utf8),
           let encoded = try? JSONSerialization.data(withJSONObject: origin.absoluteString, options: .fragmentsAllowed),
           let address = String(data: encoded, encoding: .utf8) {
            let scoped = "if (location.origin === \(address)) {\n\(script)\n}"
            configuration.userContentController.addUserScript(WKUserScript(
                source: scoped, injectionTime: .atDocumentStart, forMainFrameOnly: true))
            let chrome = "if(location.origin === \(address))window.addEventListener('nas-reader-fullscreen',function(e){" +
                "if(typeof e.detail==='boolean')window.webkit.messageHandlers.NasReadingBars.postMessage(e.detail);});"
            configuration.userContentController.addUserScript(WKUserScript(
                source: chrome, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        web = WKWebView(frame: .zero, configuration: configuration)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.translatesAutoresizingMaskIntoConstraints = false
        loading.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(web)
        view.addSubview(loading)
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            web.leadingAnchor.constraint(equalTo: safe.leadingAnchor), web.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
            web.topAnchor.constraint(equalTo: safe.topAnchor), web.bottomAnchor.constraint(equalTo: safe.bottomAnchor),
            loading.centerXAnchor.constraint(equalTo: safe.centerXAnchor), loading.centerYAnchor.constraint(equalTo: safe.centerYAnchor)
        ])
        let back = UIScreenEdgePanGestureRecognizer(target: self, action: #selector(returnGesture(_:)))
        back.edges = .left
        view.addGestureRecognizer(back)
        view.accessibilityCustomActions = [UIAccessibilityCustomAction(name: "返回连接页", target: self, selector: #selector(accessibilityReturn))]
        loading.startAnimating()
        web.load(URLRequest(url: URL(string: path, relativeTo: origin)?.absoluteURL ?? origin))
    }

    private func openHome() { loading.startAnimating(); web.load(URLRequest(url: origin)) }
    @objc private func returnGesture(_ gesture: UIScreenEdgePanGestureRecognizer) {
        if gesture.state == .ended && gesture.translation(in: view).x > 60 { dismiss(animated: true) }
    }
    @objc private func accessibilityReturn() -> Bool { dismiss(animated: true); return true }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { decisionHandler(.cancel); return }
        if navigationAction.targetFrame?.isMainFrame == true && url.fragment?.hasPrefix("/read/") != true {
            setReadingFullscreen(false)
            setReadingAwake(false)
        }
        if NasOrigin.matches(origin, url) {
            decisionHandler(.allow)
        } else if navigationAction.targetFrame?.isMainFrame == false &&
                    (url.scheme == "blob" || url.absoluteString == "about:blank" || url.absoluteString == "about:srcdoc") {
            decisionHandler(.allow) // Local EPUB frames are produced by the NAS reader.
        } else {
            decisionHandler(.cancel)
        }
    }
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url, NasOrigin.matches(origin, url) { web.load(navigationAction.request) }
        return nil
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { loading.stopAnimating() }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { showFailure(error) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { showFailure(error) }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { showFailure(nil) }

    private func showFailure(_ error: Error?) {
        if (error as? URLError)?.code == .cancelled || presentedViewController != nil { return }
        loading.stopAnimating()
        let alert = UIAlertController(title: "NAS 书库", message: "暂时无法打开书库，请检查 NAS 和网络。", preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "返回连接页", style: .cancel) { [weak self] _ in self?.dismiss(animated: true) })
        alert.addAction(UIAlertAction(title: "返回书库首页", style: .default) { [weak self] _ in self?.openHome() })
        present(alert, animated: true)
    }
}
