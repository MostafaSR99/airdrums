import CoreGraphics
import Foundation

/// The kind of limb that is allowed to play a piece.
enum LimbKind {
    case hand, foot
}

/// The four tracked limbs. Hands use an estimated stick tip, feet use the ankle.
enum Limb: CaseIterable, Hashable {
    case leftHand, rightHand, leftFoot, rightFoot

    var kind: LimbKind {
        switch self {
        case .leftHand, .rightHand: return .hand
        case .leftFoot, .rightFoot: return .foot
        }
    }
}

enum DrumPiece: String, CaseIterable, Codable, Identifiable {
    case kick, snare, hiHat, highTom, floorTom, crash, ride, cowbell

    var id: String { rawValue }

    var displayName: String {
        switch self {
        case .kick: return "Kick"
        case .snare: return "Snare"
        case .hiHat: return "Hi-Hat"
        case .highTom: return "Tom"
        case .floorTom: return "Floor Tom"
        case .crash: return "Crash"
        case .ride: return "Ride"
        case .cowbell: return "Cowbell"
        }
    }

    var playedBy: LimbKind { self == .kick ? .foot : .hand }
}

/// A hit area for one piece, in normalized image coordinates (0...1, origin top-left,
/// in the same mirrored space the user sees on screen).
struct DrumZone: Identifiable, Codable, Equatable {
    var piece: DrumPiece
    var rect: CGRect
    var id: DrumPiece { piece }
}

extension CGRect {
    /// Keeps a normalized rect inside the unit square and above a minimum size.
    func clampedToUnit(minSize: CGFloat = 0.04) -> CGRect {
        var r = self
        r.size.width = min(max(r.width, minSize), 1)
        r.size.height = min(max(r.height, minSize), 1)
        r.origin.x = min(max(r.origin.x, 0), 1 - r.width)
        r.origin.y = min(max(r.origin.y, 0), 1 - r.height)
        return r
    }

    var center: CGPoint { CGPoint(x: midX, y: midY) }
}

/// Default kit layout, expressed relative to the player's body so it can be
/// "auto-fit" to wherever the player sits in the frame.
enum KitLayout {
    /// Offsets and sizes in torso lengths, relative to the hip center.
    /// +x is screen right (the player's right in the mirrored view), +y is down.
    private struct Spot { let dx, dy, w, h: CGFloat }

    private static let spots: [DrumPiece: Spot] = [
        .hiHat:    Spot(dx: -1.05, dy: -0.25, w: 0.60, h: 0.35),
        .snare:    Spot(dx: -0.40, dy:  0.10, w: 0.60, h: 0.35),
        .highTom:  Spot(dx: -0.20, dy: -0.45, w: 0.50, h: 0.30),
        .floorTom: Spot(dx:  0.75, dy:  0.15, w: 0.60, h: 0.35),
        .crash:    Spot(dx: -1.15, dy: -0.90, w: 0.70, h: 0.40),
        .ride:     Spot(dx:  1.15, dy: -0.65, w: 0.70, h: 0.40),
        .cowbell:  Spot(dx:  0.45, dy: -0.50, w: 0.40, h: 0.25),
        .kick:     Spot(dx:  0.20, dy:  1.10, w: 0.80, h: 0.45),
    ]

    /// - Parameters:
    ///   - hip: hip center, normalized.
    ///   - torso: torso length in normalized *y* units.
    ///   - aspect: image width / height.
    static func zones(hip: CGPoint, torso: CGFloat, aspect: CGFloat) -> [DrumZone] {
        DrumPiece.allCases.compactMap { piece in
            guard let s = spots[piece] else { return nil }
            let torsoX = torso / aspect
            let w = s.w * torsoX
            let h = s.h * torso
            let cx = hip.x + s.dx * torsoX
            let cy = hip.y + s.dy * torso
            let rect = CGRect(x: cx - w / 2, y: cy - h / 2, width: w, height: h)
            return DrumZone(piece: piece, rect: rect.clampedToUnit())
        }
    }

    static func defaultZones() -> [DrumZone] {
        zones(hip: CGPoint(x: 0.5, y: 0.55), torso: 0.3, aspect: 16.0 / 9.0)
    }
}

/// Saves the user's kit layout between launches.
enum ZoneStore {
    private static let key = "drumZones.v1"

    static func load() -> [DrumZone]? {
        guard let data = UserDefaults.standard.data(forKey: key),
              let zones = try? JSONDecoder().decode([DrumZone].self, from: data),
              zones.count == DrumPiece.allCases.count else { return nil }
        return zones
    }

    static func save(_ zones: [DrumZone]) {
        if let data = try? JSONEncoder().encode(zones) {
            UserDefaults.standard.set(data, forKey: key)
        }
    }
}
