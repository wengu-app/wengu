import SwiftUI

/// Keep the opening angle continuous even when individual sheets become too thin to draw.
struct ReviewFanLayout {
    enum Kind { case new, learning, review }
    let sheets: [Kind]
    let halfAngle: Double

    init(_ counts: QueueCounts) {
        let gaps = Double(max(0, counts.total - 1))
        halfAngle = 70 * pow(gaps / (gaps + 48), 0.65)

        // Give each nonempty queue a visible edge, then divide the remaining
        // layers in proportion to the cards left in each queue.
        let groups: [(Kind, Int)] = [
            (.new, counts.new), (.learning, counts.learning), (.review, counts.review)
        ].filter { $0.1 > 0 }
        let budget = min(counts.total, 40) - groups.count
        let remaining = Double(max(1, counts.total - groups.count))
        var cumulative = 0
        var allocated = 0
        var layers: [Kind] = []
        for (kind, count) in groups {
            cumulative += count - 1
            let boundary = Int((Double(cumulative) * Double(budget) / remaining).rounded())
            layers.append(contentsOf: repeatElement(kind, count: 1 + boundary - allocated))
            allocated = boundary
        }
        sheets = layers
    }
}

struct ReviewFan: View {
    let counts: QueueCounts
    let question: String?
    let namespace: Namespace.ID
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var spread = false

    var body: some View {
        let layout = ReviewFanLayout(counts)
        GeometryReader { geometry in
            let unit = geometry.size.width / 180
            let last = layout.sheets.count - 1
            ZStack {
                ForEach(layout.sheets.indices, id: \.self) { i in
                    let position = last == 0 ? 0.5 : Double(i) / Double(last)
                    let angle = layout.halfAngle * (2 * position - 1)
                    let rotation = Angle.degrees(angle)
                    let opened = spread || reduceMotion
                    let x = opened ? 55 * sin(rotation.radians) : (position - 0.5) * 5
                    let y = opened ? 115 - layout.halfAngle * 0.15 - 55 * cos(rotation.radians) : 62 - position * 5
                    Group {
                        if i == last {
                            sheet(layout.sheets[i], front: last > 0, unit: unit)
                                .overlay {
                                    if let question { preview(question, unit: unit) }
                                }
                                .matchedTransitionSource(id: "topCard", in: namespace)
                        } else {
                            sheet(layout.sheets[i], front: false, unit: unit)
                        }
                    }
                    .frame(width: 53 * unit, height: 75 * unit)
                    .shadow(color: .black.opacity(i == 0 || i == last ? 0.16 : 0), radius: 4, y: 3)
                    .rotationEffect(.degrees(opened ? angle : -5))
                    .position(x: unit * (90 + x), y: unit * y)
                    // Start during the launch fade. Stagger the finish instead of delaying the first frame.
                    .animation(reduceMotion ? nil : .timingCurve(0.31, 0.29, 0.28, 1,
                                                                 duration: 1.26 + 0.16 * position), value: spread)
                }
            }
        }
        .onAppear { spread = true }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    private func preview(_ question: String, unit: CGFloat) -> some View {
        let excerpt = question.drop(while: \.isWhitespace).prefix(120)
            .split(whereSeparator: \.isWhitespace).joined(separator: " ")
        let line = Text(verbatim: excerpt)
        let rule = Rectangle().fill(Color.muted.opacity(0.4)).frame(height: 0.6)
        return VStack(spacing: 7 * unit) {
            ViewThatFits(in: .horizontal) {
                line.font(.system(size: 12 * unit, design: .serif)).fixedSize()
                line.font(.system(size: 9.5 * unit, design: .serif)).fixedSize()
                line.font(.system(size: 7.5 * unit, design: .serif)).fixedSize()
                // Fade the third line without dimming a shorter question.
                line.font(.system(size: 7.4 * unit, design: .serif))
                    .lineSpacing(1.55 * unit)
                    .multilineTextAlignment(.leading)
                    .frame(width: 41 * unit, alignment: .leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxHeight: 32 * unit, alignment: .top)
                    .mask(alignment: .top) {
                        LinearGradient(colors: [.black, .black, .clear], startPoint: .top, endPoint: .bottom)
                            .frame(height: 32 * unit)
                    }
            }
            .foregroundStyle(Color.ink.opacity(0.82))
            .frame(width: 41 * unit)
            HStack(spacing: 2 * unit) {
                rule
                Image("Mark").resizable().scaledToFit().frame(width: 6 * unit, height: 5 * unit)
                    .foregroundStyle(Color.seal)
                rule
            }
            .frame(width: 25 * unit)
        }
    }

    private func sheet(_ kind: ReviewFanLayout.Kind, front: Bool, unit: CGFloat) -> some View {
        let tint: Color = switch kind {
        case .new: .blueInk
        case .learning: .seal
        case .review: .greenInk
        }
        let shape = RoundedRectangle(cornerRadius: 5 * unit, style: .continuous)
        let dark = scheme == .dark
        return shape.fill(Color.sheet)
            .overlay(shape.fill(tint.opacity(front ? (dark ? 0.22 : 0.07) : 0.55)))
            .overlay(shape.fill(LinearGradient(colors: [.white.opacity(dark ? 0.1 : 0.22), .clear, .black.opacity(0.06)],
                                               startPoint: .topLeading, endPoint: .bottomTrailing)))
            .overlay(shape.strokeBorder(.white.opacity(dark ? 0.15 : 0.62), lineWidth: 0.65).padding(0.55))
            .overlay(shape.strokeBorder(.black.opacity(dark ? 0.45 : 0.28), lineWidth: 0.6))
    }
}
