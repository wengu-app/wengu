import CoreText
import SwiftUI

extension Font {
    // Use the text cut of New York to keep the strokes even at display size.
    static func reviewCount(size: CGFloat) -> Font {
        let base = UIFont.systemFont(ofSize: size)
        guard let serif = base.fontDescriptor.withDesign(.serif) else { return Font(base) }
        let opticalSize = UIFontDescriptor.AttributeName(rawValue: kCTFontOpticalSizeAttribute as String)
        let descriptor = serif.addingAttributes([opticalSize: 14])
        return Font(UIFont(descriptor: descriptor, size: base.pointSize))
    }
}

extension Color {
    private static func pair(_ light: Int, _ dark: Int) -> Color {
        Color(uiColor: UIColor { trait in
            let value = trait.userInterfaceStyle == .dark ? dark : light
            return UIColor(red: CGFloat(value >> 16) / 255, green: CGFloat(value >> 8 & 255) / 255,
                           blue: CGFloat(value & 255) / 255, alpha: 1)
        })
    }

    static let paper = pair(0xF5F3EE, 0x18191C)
    static let sheet = pair(0xFBFAF7, 0x23252A)
    static let ink = pair(0x1D1C19, 0xE4E2DC)
    static let muted = pair(0x666259, 0xAAA89F)
    static let rule = pair(0xDFDBD1, 0x393A40)
    static let seal = pair(0xB84222, 0xED8564)
    static let blueInk = pair(0x42658D, 0x89AEDA)
    static let goldInk = pair(0x936422, 0xDBAC62)
    static let greenInk = pair(0x346F5A, 0x79B9A0)
}

struct PageLayout {
    let sideBySide: Bool
    let contentWidth: CGFloat

    init(_ size: CGSize) {
        sideBySide = size.width >= 960 && size.width > size.height
        let margin: CGFloat = size.width >= 600 ? 48 : 24
        contentWidth = min(sideBySide ? 1100 : 672, max(0, size.width - 2 * margin))
    }

    func sections(spacing: CGFloat) -> AnyLayout {
        sideBySide ? AnyLayout(HStackLayout(alignment: .top, spacing: 64))
                   : AnyLayout(VStackLayout(alignment: .leading, spacing: spacing))
    }
}

struct PrimaryButton: View {
    let title: String
    var icon: String?
    let action: () -> Void

    init(_ title: String, icon: String? = nil, action: @escaping () -> Void) {
        self.title = title
        self.icon = icon
        self.action = action
    }

    var body: some View {
        Button(action: action) {
            HStack(spacing: 8) {
                Text(title)
                if let icon { Image(systemName: icon).font(.subheadline.weight(.semibold)) }
            }
            .frame(maxWidth: .infinity, minHeight: 34)
            .font(.headline)
        }
        .foregroundStyle(.white)
        .buttonStyle(.glassProminent)
        .controlSize(.large)
        .tint(Color(red: 0.72, green: 0.26, blue: 0.13))
    }
}

struct DeckCover: View {
    let deck: Deck
    var body: some View {
        let colors: [Color] = [.seal, .blueInk, .greenInk, .goldInk]
        let color = colors[max(0, deck.cover - 1) % colors.count]
        RoundedRectangle(cornerRadius: 6, style: .continuous)
            .fill(color.opacity(0.12))
            .overlay(alignment: .leading) {
                Rectangle().fill(color.opacity(0.3)).frame(width: 1).padding(.leading, 6)
            }
            .overlay {
                Group {
                    if deck.symbol == "textformat" {
                        Text(verbatim: "Aa").font(.system(size: 19, weight: .medium, design: .serif))
                    } else {
                        Image(systemName: deck.symbol).font(.system(size: 19, weight: .medium))
                    }
                }
                .foregroundStyle(color).padding(.leading, 5)
            }
            .frame(width: 40, height: 46)
            .accessibilityHidden(true)
    }
}

struct Breakdown: View {
    let counts: QueueCounts
    var body: some View {
        HStack(spacing: 17) {
            item("新卡", counts.new, .blueInk)
            item("学习中", counts.learning, .seal)
            item("复习", counts.review, .greenInk)
        }
        .font(.subheadline)
    }

    private func item(_ label: String, _ count: Int, _ color: Color) -> some View {
        HStack(spacing: 6) {
            Circle().fill(color).frame(width: 6, height: 6)
            Text(label).foregroundStyle(Color.muted)
            Text("\(count)").monospacedDigit().fontWeight(.medium)
        }.accessibilityElement(children: .combine)
    }
}
