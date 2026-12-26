import AVFoundation
import Speech

/// Transcribes on this Mac, for the agents whose own command line takes no dictation in the spoken language.
@MainActor
final class Dictation {
    enum Event {
        case starting, listening(String), finishing(String), done(String), failed(String)
    }

    private struct Problem: LocalizedError {
        let errorDescription: String?
    }

    private let report: (Event) -> Void
    private var analyzer: SpeechAnalyzer?
    private var input: AsyncStream<AnalyzerInput>.Continuation?
    private var engine: AVAudioEngine?
    private var work: Task<Void, Never>?
    private var settled = ""
    private var tentative = ""
    /// The transcriber puts spaces around Chinese punctuation.
    private var heard: String {
        (settled + tentative)
            .replacing(/([\p{Han}，。？！、；：])\s+(?=[\p{Han}，。？！、；：])/) { $0.output.1 }
            .trimmingCharacters(in: .whitespaces)
    }

    init(report: @escaping (Event) -> Void) { self.report = report }

    static func allowMicrophone() async -> Bool { await AVCaptureDevice.requestAccess(for: .audio) }

    func start(language: String, words: [String] = [], file: AVAudioFile? = nil) {
        cancel()
        settled = ""
        tentative = ""
        report(.starting)
        work = Task {
            do { try await run(language: language, words: words, file: file) } catch is CancellationError {} catch {
                silence()
                report(.failed(error.localizedDescription))
            }
        }
    }

    private func run(language: String, words: [String], file: AVAudioFile?) async throws {
        guard let locale = await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: language)) else {
            throw Problem(errorDescription: "这台 Mac 的听写不支持这个语言")
        }
        let transcriber = SpeechTranscriber(locale: locale, transcriptionOptions: [], reportingOptions: [.volatileResults, .fastResults], attributeOptions: [])
        if let download = try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) { try await download.downloadAndInstall() }
        guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber]) else {
            throw Problem(errorDescription: "这台 Mac 的听写用不了")
        }
        let analyzer = SpeechAnalyzer(modules: [transcriber])
        self.analyzer = analyzer
        let context = AnalysisContext()
        context.contextualStrings[.general] = words
        try await analyzer.setContext(context)
        let (stream, input) = AsyncStream<AnalyzerInput>.makeStream()
        self.input = input
        try await analyzer.start(inputSequence: stream)
        try Task.checkCancellation()
        if let file { try feed(file, as: format, into: input) } else { try listen(as: format, into: input) }
        report(.listening(""))
        for try await result in transcriber.results {
            let text = String(result.text.characters)
            if result.isFinal {
                settled += text
                tentative = ""
            } else {
                tentative = text
            }
            report(.listening(heard))
        }
        try Task.checkCancellation()
        report(.done(heard))
    }

    private func listen(as format: AVAudioFormat, into input: AsyncStream<AnalyzerInput>.Continuation) throws {
        let engine = AVAudioEngine()
        let source = engine.inputNode.outputFormat(forBus: 0)
        guard source.sampleRate > 0, let converter = AVAudioConverter(from: source, to: format) else {
            throw Problem(errorDescription: "没有找到麦克风")
        }
        engine.inputNode.installTap(onBus: 0, bufferSize: 4096, format: source) { @Sendable buffer, _ in
            if let converted = Self.convert(buffer, with: converter) { input.yield(AnalyzerInput(buffer: converted)) }
        }
        engine.prepare()
        try engine.start()
        self.engine = engine
    }

    private func feed(_ file: AVAudioFile, as format: AVAudioFormat, into input: AsyncStream<AnalyzerInput>.Continuation) throws {
        guard let converter = AVAudioConverter(from: file.processingFormat, to: format) else { return }
        while file.framePosition < file.length, let buffer = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: 4096) {
            try file.read(into: buffer)
            if let converted = Self.convert(buffer, with: converter) { input.yield(AnalyzerInput(buffer: converted)) }
        }
    }

    private nonisolated static func convert(_ buffer: AVAudioPCMBuffer, with converter: AVAudioConverter) -> AVAudioPCMBuffer? {
        let ratio = converter.outputFormat.sampleRate / converter.inputFormat.sampleRate
        guard let output = AVAudioPCMBuffer(pcmFormat: converter.outputFormat, frameCapacity: AVAudioFrameCount(Double(buffer.frameLength) * ratio) + 64) else { return nil }
        var given = false
        let status = converter.convert(to: output, error: nil) { _, state in
            state.pointee = given ? .noDataNow : .haveData
            defer { given = true }
            return given ? nil : buffer
        }
        return status == .error || output.frameLength == 0 ? nil : output
    }

    private func silence() {
        engine?.inputNode.removeTap(onBus: 0)
        engine?.stop()
        engine = nil
        input?.finish()
        input = nil
    }

    func stop() {
        guard let analyzer else {
            cancel()
            return report(.done(""))
        }
        report(.finishing(heard))
        silence()
        Task { try? await analyzer.finalizeAndFinishThroughEndOfInput() }
        self.analyzer = nil
    }

    func cancel() {
        work?.cancel()
        work = nil
        silence()
        if let analyzer { Task { await analyzer.cancelAndFinishNow() } }
        analyzer = nil
    }
}
