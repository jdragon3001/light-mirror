// Core ML for the live mirror. One WebSocket on this Mac only (127.0.0.1); only pages from this Mac may use it.
// In : u32 id, u32 which model, then w*h*3 colour bytes.  Out: u32 id, f32 ms, then every output as half floats, row-major.
// First message out: [{"w","h","outs":[shape,...]}, ...] as text.
//   helper <port|bench> <unit:model> [<unit:model> ...]      unit: ne (Neural Engine) or gpu
import Foundation; import CoreML; import Network; import Accelerate
let args = CommandLine.arguments
final class Net {
    let model: MLModel; let w: Int, h: Int; let input: MLMultiArray; let outs: [String]; let shapes: [[Int]]; let queue: DispatchQueue
    init(_ spec: String) throws {
        let q = spec.split(separator: ":", maxSplits: 1); let cfg = MLModelConfiguration(); cfg.computeUnits = q[0] == "gpu" ? .cpuAndGPU : .cpuAndNeuralEngine; var u = URL(fileURLWithPath: String(q[1]))
        if u.pathExtension == "mlpackage" { let c = u.deletingPathExtension().appendingPathExtension("mlmodelc"); if !FileManager.default.fileExists(atPath: c.path) { try FileManager.default.moveItem(at: try MLModel.compileModel(at: u), to: c) }; u = c }
        model = try MLModel(contentsOf: u, configuration: cfg); let shape = model.modelDescription.inputDescriptionsByName["image"]!.multiArrayConstraint!.shape; h = shape[2].intValue; w = shape[3].intValue
        input = try MLMultiArray(shape: shape, dataType: .float32); outs = model.modelDescription.outputDescriptionsByName.keys.sorted(); queue = DispatchQueue(label: spec, qos: .userInteractive)
        let r = try model.prediction(from: MLDictionaryFeatureProvider(dictionary: ["image": input])); shapes = outs.map { r.featureValue(for: $0)!.multiArrayValue!.shape.map { $0.intValue } }
    }
    func run(_ rgb: UnsafePointer<UInt8>) throws -> Data {
        let N = w * h, p = input.dataPointer.assumingMemoryBound(to: Float.self); var k: Float = 1 / 255
        for c in 0..<3 { vDSP_vfltu8(rgb + c, 3, p + c * N, 1, vDSP_Length(N)); vDSP_vsmul(p + c * N, 1, &k, p + c * N, 1, vDSP_Length(N)) }
        let r = try model.prediction(from: MLDictionaryFeatureProvider(dictionary: ["image": input])); var out = Data(capacity: N * 12)
        for n in outs { let a = r.featureValue(for: n)!.multiArrayValue!; let d = a.shape.map { $0.intValue }, s = a.strides.map { $0.intValue }, w = d.last!, rows = a.count / w, half = a.dataType == .float16
            a.withUnsafeBytes { b in var t = [Float16](repeating: 0, count: w)
                for y in 0..<rows { var q = y, o = 0; for i in stride(from: d.count - 2, through: 0, by: -1) { o += (q % d[i]) * s[i]; q /= d[i] }
                    if half { out.append((b.baseAddress! + o * 2).assumingMemoryBound(to: UInt8.self), count: w * 2) } else { let f = (b.baseAddress! + o * 4).assumingMemoryBound(to: Float.self); for i in 0..<w { t[i] = Float16(f[i]) }; t.withUnsafeBytes { out.append(contentsOf: $0) } } } } }
        return out
    }
}
func now() -> Double { Double(DispatchTime.now().uptimeNanoseconds) / 1e6 }
setvbuf(stdout, nil, _IOLBF, 0); let nets = try args.dropFirst(2).map { try Net($0) }
if args[1] == "bench" { for n in nets { let x = [UInt8](repeating: 90, count: n.w * n.h * 3); var t: [Double] = []; for _ in 0..<40 { let a = now(); _ = try n.run(x); t.append(now() - a) }; t = Array(t.dropFirst(5)).sorted(); print("\(n.queue.label) median \(t[t.count / 2]) ms, worst \(t.last!) ms, \(n.w)x\(n.h) outs \(n.shapes)") }; exit(0) }
let ws = NWProtocolWebSocket.Options(); ws.maximumMessageSize = 16 << 20; ws.autoReplyPing = true
// Only pages from this Mac may use it.
ws.setClientRequestHandler(.main) { _, headers in let o = headers.first { $0.name.lowercased() == "origin" }?.value ?? ""; let ok = o.range(of: #"^http://(localhost|127\.0\.0\.1)(:\d+)?$"#, options: .regularExpression) != nil; return NWProtocolWebSocket.Response(status: ok ? .accept : .reject, subprotocol: nil) }
let par = NWParameters.tcp; par.defaultProtocolStack.applicationProtocols.insert(ws, at: 0); par.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: NWEndpoint.Port(args[1])!); (par.defaultProtocolStack.transportProtocol as? NWProtocolTCP.Options)?.noDelay = true
let listener = try NWListener(using: par)
listener.newConnectionHandler = { c in
    func next() { c.receiveMessage { data, _, _, err in
        if let d = data, d.count > 8 { let which = Int(d.withUnsafeBytes { $0.loadUnaligned(fromByteOffset: 4, as: UInt32.self) }); if which < nets.count, d.count == nets[which].w * nets[which].h * 3 + 8 { let n = nets[which]; n.queue.async { let t = now(); do {
            let o = try d.withUnsafeBytes { try n.run($0.baseAddress!.assumingMemoryBound(to: UInt8.self) + 8) }; var ms = Float(now() - t); var m = Data(d.prefix(4)); m.append(Data(bytes: &ms, count: 4)); m.append(o)
            c.send(content: m, contentContext: .init(identifier: "r", metadata: [NWProtocolWebSocket.Metadata(opcode: .binary)]), completion: .idempotent) } catch { print("error \(error)") } } } }
        if err == nil { next() } else { c.cancel() } } }
    c.start(queue: .main); next(); let hello = "[" + nets.map { "{\"w\":\($0.w),\"h\":\($0.h),\"outs\":\($0.shapes)}" }.joined(separator: ",") + "]"; c.send(content: hello.data(using: .utf8), contentContext: .init(identifier: "h", metadata: [NWProtocolWebSocket.Metadata(opcode: .text)]), completion: .idempotent)
}
listener.stateUpdateHandler = { s in if case .ready = s { print("ready") }; if case .failed(let e) = s { print("failed \(e)"); exit(1) } }
listener.start(queue: .main); dispatchMain()
