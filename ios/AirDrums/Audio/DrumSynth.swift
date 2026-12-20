import AVFoundation

/// Builds simple synthesized drum sounds so the app works with no audio files.
/// Swap these for recorded samples later (see README roadmap).
enum DrumSynth {
    private static let twoPi = 2 * Float.pi

    static func buffer(for piece: DrumPiece, format: AVAudioFormat) -> AVAudioPCMBuffer? {
        let sr = Float(format.sampleRate)
        let samples = normalized(render(piece, sr: sr), peak: gain(for: piece))
        guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(samples.count)),
              let channel = buffer.floatChannelData?[0] else { return nil }
        buffer.frameLength = AVAudioFrameCount(samples.count)
        for i in 0..<samples.count { channel[i] = samples[i] }
        return buffer
    }

    private static func gain(for piece: DrumPiece) -> Float {
        switch piece {
        case .kick: return 0.95
        case .snare: return 0.9
        case .highTom, .floorTom: return 0.85
        case .crash: return 0.6
        case .hiHat, .ride, .cowbell: return 0.5
        }
    }

    private static func render(_ piece: DrumPiece, sr: Float) -> [Float] {
        switch piece {
        case .kick: return kick(sr)
        case .snare: return snare(sr)
        case .hiHat: return cymbal(sr, duration: 0.15, decay: 40, cutoff: 7000, noiseMix: 0.6, pitch: 1)
        case .crash: return cymbal(sr, duration: 2.0, decay: 2.2, cutoff: 4000, noiseMix: 0.7, pitch: 1)
        case .ride: return ride(sr)
        case .highTom: return tom(sr, base: 190)
        case .floorTom: return tom(sr, base: 95)
        case .cowbell: return cowbell(sr)
        }
    }

    // MARK: - Voices

    private static func kick(_ sr: Float) -> [Float] {
        generate(sr, duration: 0.5) { t in
            // Pitch sweeps 160 Hz -> 50 Hz; phase is the integral of frequency.
            let phase: Float = twoPi * (50 * t + (110.0 / 30.0) * (1 - expf(-30 * t)))
            let body: Float = sinf(phase) * expf(-7 * t)
            let click: Float = t < 0.004 ? Float.random(in: -1...1) * (1 - t / 0.004) * 0.4 : 0
            return body + click
        }
    }

    private static func snare(_ sr: Float) -> [Float] {
        let duration: Float = 0.3
        let noise = highPass(generate(sr, duration: duration) { _ in Float.random(in: -1...1) },
                             cutoff: 1500, sr: sr)
        return noise.enumerated().map { i, n in
            let t = Float(i) / sr
            let tone1: Float = sinf(twoPi * 185 * t) * expf(-25 * t) * 0.6
            let tone2: Float = sinf(twoPi * 330 * t) * expf(-30 * t) * 0.3
            let rattle: Float = n * expf(-16 * t) * 0.9
            return tone1 + tone2 + rattle
        }
    }

    private static func tom(_ sr: Float, base: Float) -> [Float] {
        generate(sr, duration: 0.6) { t in
            let phase: Float = twoPi * (base * t + base * 0.6 / 12 * (1 - expf(-12 * t)))
            let body: Float = sinf(phase) * expf(-8 * t)
            let attack: Float = t < 0.01 ? Float.random(in: -1...1) * (1 - t / 0.01) * 0.2 : 0
            return body + attack
        }
    }

    /// Classic "six detuned square waves + noise" metallic sound.
    private static let metalFreqs: [Float] = [205.3, 304.4, 369.6, 522.7, 540.0, 800.0]

    private static func cymbal(_ sr: Float, duration: Float, decay: Float, cutoff: Float,
                               noiseMix: Float, pitch: Float) -> [Float] {
        let raw = generate(sr, duration: duration) { t in
            var metal: Float = 0
            for f in metalFreqs { metal += square(f * pitch, t) }
            metal /= Float(metalFreqs.count)
            return metal * (1 - noiseMix) + Float.random(in: -1...1) * noiseMix
        }
        let filtered = highPass(highPass(raw, cutoff: cutoff, sr: sr), cutoff: cutoff, sr: sr)
        return filtered.enumerated().map { i, x in
            let t = Float(i) / sr
            let attack: Float = min(1, t / 0.002)
            return x * expf(-decay * t) * attack
        }
    }

    private static func ride(_ sr: Float) -> [Float] {
        let wash = cymbal(sr, duration: 1.8, decay: 2.0, cutoff: 3000, noiseMix: 0.3, pitch: 1.6)
        return wash.enumerated().map { i, x in
            let t = Float(i) / sr
            let bell: Float = sinf(twoPi * 2400 * t) * 0.15 + sinf(twoPi * 3700 * t) * 0.1
            return x + bell * expf(-6 * t)
        }
    }

    private static func cowbell(_ sr: Float) -> [Float] {
        let raw = generate(sr, duration: 0.4) { t in
            let tone: Float = (square(587, t) + square(845, t)) * 0.5
            let env: Float = 0.7 * expf(-14 * t) + 0.3 * expf(-4 * t)
            return tone * env
        }
        return highPass(raw, cutoff: 400, sr: sr)
    }

    // MARK: - Helpers

    private static func generate(_ sr: Float, duration: Float, _ f: (Float) -> Float) -> [Float] {
        let count = Int(sr * duration)
        var out = [Float](repeating: 0, count: count)
        for i in 0..<count { out[i] = f(Float(i) / sr) }
        return out
    }

    private static func square(_ freq: Float, _ t: Float) -> Float {
        (freq * t).truncatingRemainder(dividingBy: 1) < 0.5 ? 1 : -1
    }

    private static func highPass(_ x: [Float], cutoff: Float, sr: Float) -> [Float] {
        guard x.count > 1 else { return x }
        let rc = 1 / (twoPi * cutoff)
        let a = rc / (rc + 1 / sr)
        var y = [Float](repeating: 0, count: x.count)
        for i in 1..<x.count { y[i] = a * (y[i - 1] + x[i] - x[i - 1]) }
        return y
    }

    private static func normalized(_ x: [Float], peak: Float) -> [Float] {
        let maxAbs = x.reduce(Float(0)) { max($0, abs($1)) }
        guard maxAbs > 0 else { return x }
        let k = peak / maxAbs
        return x.map { $0 * k }
    }
}
