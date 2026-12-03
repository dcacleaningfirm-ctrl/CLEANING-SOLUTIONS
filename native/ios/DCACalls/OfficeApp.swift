import SwiftUI
import UIKit
import AVFoundation

final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        OfficePhone.shared.start()
        return true
    }
}

@main
struct OfficeApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var delegate
    var body: some Scene { WindowGroup { OfficeScreen() } }
}

struct OfficeScreen: View {
    @ObservedObject private var phone = OfficePhone.shared
    @State private var pin = ""
    @State private var busy = false
    @State private var status = ""
    @State private var available = UserDefaults.standard.bool(forKey: "available")
    var body: some View {
        NavigationStack {
            Form {
                Section("Shacole’s office phone") {
                    SecureField("DCA Pro PIN", text: $pin).keyboardType(.numberPad)
                    Button(available ? "Refresh calling registration" : "Receive office calls") { update(true) }
                    if available { Button("Stop receiving calls") { update(false) } }
                    if !status.isEmpty { Text(status) }
                }.disabled(busy)
                Link("Open DCA Pro Manager", destination: URL(string:"https://www.dcacleaningsolutions.com/manager/")!)
            }.navigationTitle("DCA Pro")
        }
    }
    private func update(_ enable: Bool) {
        guard !pin.isEmpty else { status = "Enter your DCA Pro PIN."; return }
        busy = true
        Task { @MainActor in
            defer { busy = false; pin = "" }
            do {
                try await OfficeAPI.signIn(pin: pin)
                if enable {
                    let allowed = await withCheckedContinuation { result in
                        AVAudioSession.sharedInstance().requestRecordPermission { result.resume(returning: $0) }
                    }
                    guard allowed else { throw OfficeAPI.problem("Allow microphone access in iPhone Settings to answer calls.") }
                    try await phone.register()
                    _ = try await OfficeAPI.action("available")
                } else {
                    _ = try await OfficeAPI.action("offline")
                    try await phone.unregister()
                }
                available = enable
                UserDefaults.standard.set(enable, forKey:"available")
                status = enable ? "Ready for incoming DCA Pro calls." : "Office calling is off."
            } catch { status = error.localizedDescription }
        }
    }
}

enum OfficeAPI {
    static let root = "https://www.dcacleaningsolutions.com/api/"
    static func problem(_ message: String) -> NSError {
        NSError(domain:"DCA Pro", code:1, userInfo:[NSLocalizedDescriptionKey:message])
    }
    static func request(_ path: String, _ body: [String:Any]? = nil) async throws -> [String:Any] {
        var request = URLRequest(url:URL(string:root + path)!)
        request.cachePolicy = .reloadIgnoringLocalCacheData
        if let body {
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField:"Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject:body)
        }
        let (data, response) = try await URLSession.shared.data(for:request)
        let json = (try? JSONSerialization.jsonObject(with:data)) as? [String:Any] ?? [:]
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            throw problem(json["error"] as? String ?? "DCA Pro could not complete the request.")
        }
        return json
    }
    static func signIn(pin: String) async throws {
        let roster = try await request("manager-login")
        let matches = (roster["employees"] as? [[String:Any]] ?? []).filter {
            ($0["name"] as? String)?.lowercased() == "shacole jackson"
        }
        guard matches.count == 1, let id = matches[0]["id"] as? Int else { throw problem("Shacole’s active DCA account could not be identified.") }
        _ = try await request("manager-login", ["employeeId":id, "pin":pin])
    }
    static func action(_ action: String) async throws -> [String:Any] {
        try await request("office-iphone", ["action":action])
    }
}
