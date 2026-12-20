import SwiftUI

extension DrumPiece {
    var color: Color {
        switch self {
        case .kick: return .red
        case .snare: return .orange
        case .hiHat: return .yellow
        case .highTom: return .green
        case .floorTom: return .mint
        case .crash: return .cyan
        case .ride: return .blue
        case .cowbell: return .purple
        }
    }
}

extension Limb {
    var color: Color {
        switch self {
        case .leftHand: return .pink
        case .rightHand: return .teal
        case .leftFoot, .rightFoot: return .white
        }
    }
}

/// The rect an image of `imageSize` occupies when aspect-fit into `container`
/// (matches the preview layer's `.resizeAspect`).
func aspectFitRect(imageSize: CGSize, in container: CGSize) -> CGRect {
    guard imageSize.width > 0, imageSize.height > 0 else { return CGRect(origin: .zero, size: container) }
    let scale = min(container.width / imageSize.width, container.height / imageSize.height)
    let size = CGSize(width: imageSize.width * scale, height: imageSize.height * scale)
    return CGRect(x: (container.width - size.width) / 2, y: (container.height - size.height) / 2,
                  width: size.width, height: size.height)
}

extension CGRect {
    /// Maps a normalized point into this rect.
    func point(_ p: CGPoint) -> CGPoint {
        CGPoint(x: minX + p.x * width, y: minY + p.y * height)
    }

    /// Maps a normalized rect into this rect.
    func rect(_ r: CGRect) -> CGRect {
        CGRect(x: minX + r.minX * width, y: minY + r.minY * height,
               width: r.width * width, height: r.height * height)
    }
}
