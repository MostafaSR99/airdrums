import AVFoundation

/// Low-latency playback: every piece has a few pre-attached player nodes with
/// pre-rendered buffers, so a hit only has to schedule a buffer.
final class DrumAudioEngine {
    private let engine = AVAudioEngine()
    private let format = AVAudioFormat(standardFormatWithSampleRate: 44_100, channels: 1)!
    private let voicesPerPiece = 4

    private var buffers: [DrumPiece: AVAudioPCMBuffer] = [:]
    private var voices: [DrumPiece: [AVAudioPlayerNode]] = [:]
    private var nextVoice: [DrumPiece: Int] = [:]
    private let lock = NSLock()
    private var configObserver: NSObjectProtocol?

    init() {
        configureSession()

        for piece in DrumPiece.allCases {
            buffers[piece] = DrumSynth.buffer(for: piece, format: format)
            var nodes: [AVAudioPlayerNode] = []
            for _ in 0..<voicesPerPiece {
                let node = AVAudioPlayerNode()
                engine.attach(node)
                engine.connect(node, to: engine.mainMixerNode, format: format)
                nodes.append(node)
            }
            voices[piece] = nodes
        }
        engine.mainMixerNode.outputVolume = 0.85

        // Headphones plugged/unplugged etc. stop the engine; restart it.
        configObserver = NotificationCenter.default.addObserver(
            forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main
        ) { [weak self] _ in self?.start() }

        start()
    }

    deinit {
        if let configObserver { NotificationCenter.default.removeObserver(configObserver) }
    }

    private func configureSession() {
        let session = AVAudioSession.sharedInstance()
        do {
            try session.setCategory(.playback, mode: .default, options: [.mixWithOthers])
            // Ask for ~5 ms output buffers. iOS may round this up.
            try session.setPreferredIOBufferDuration(0.005)
            try session.setActive(true)
        } catch {
            print("Audio session error: \(error)")
        }
    }

    func start() {
        lock.lock(); defer { lock.unlock() }
        do {
            if !engine.isRunning { try engine.start() }
            voices.values.flatMap { $0 }.forEach { $0.play() }
        } catch {
            print("Audio engine failed to start: \(error)")
        }
    }

    /// Safe to call from any thread.
    func play(_ piece: DrumPiece, velocity: Float) {
        lock.lock(); defer { lock.unlock() }
        guard engine.isRunning, let buffer = buffers[piece], let nodes = voices[piece] else { return }
        let index = nextVoice[piece, default: 0]
        nextVoice[piece] = (index + 1) % nodes.count

        let node = nodes[index]
        // Slight curve so soft hits are clearly softer.
        node.volume = 0.1 + 0.9 * powf(min(max(velocity, 0), 1), 1.4)
        node.scheduleBuffer(buffer, at: nil, options: .interrupts, completionHandler: nil)
        if !node.isPlaying { node.play() }
    }
}
