import CoreGraphics
import Observation

/// An agent in the list of what is used of all plans, which the sidebar opens.
public struct UsageOverviewRow: Equatable, Identifiable, Sendable {
  public let provider: ProviderKind
  /// Nil while the agent is asked for the first time.
  public let usage: ProviderUsage?

  public var id: ProviderKind { provider }

  /// The limits that the row (`tightest`) leaves something to say of: all that are for some models only, as it does not
  /// name them, and the one for all models where another is tighter.
  public var details: [UsageWindow] {
    guard let usage else { return [] }
    let told = usage.tightest
    return usage.groups.joined().filter { $0.models != nil || !told.contains($0) }
  }
}

extension UsageStore {
  /// The agents with something to tell. One that was never asked before is among them while it is, but only if it is
  /// `installed`: any other would be gone again with the answer.
  public func overview(installed: Set<ProviderKind>) -> [UsageOverviewRow] {
    ProviderKind.allCases.compactMap { provider in
      if let usage = usage[provider] { return usage.isEmpty ? nil : UsageOverviewRow(provider: provider, usage: usage) }
      guard reads[provider] != nil, installed.contains(provider) else { return nil }
      return UsageOverviewRow(provider: provider, usage: nil)
    }
  }
}

/// What the pointer and the keys do in the open list.
@MainActor
@Observable
public final class UsageOverviewPicking {
  /// The agent whose row is lit, by the pointer or the keys.
  public private(set) var highlighted: ProviderKind?
  /// The one whose details are shown.
  public private(set) var opened: ProviderKind?

  public init() {}

  /// The pointer has come to a row that opens, or has left it.
  public func point(at provider: ProviderKind, isOn: Bool) {
    if isOn { highlighted = provider } else if highlighted == provider { highlighted = nil }
  }

  public func toggle(_ provider: ProviderKind) { opened = opened == provider ? nil : provider }

  /// To the next of the rows that open, around the ends.
  public func move(by step: Int, in rows: [UsageOverviewRow]) {
    let providers = rows.filter { !$0.details.isEmpty }.map(\.provider)
    guard !providers.isEmpty else { return }
    if let current = highlighted.flatMap(providers.firstIndex) {
      highlighted = providers[(current + step + providers.count) % providers.count]
    } else {
      highlighted = step > 0 ? providers.first : providers.last
    }
  }

  /// Opens or closes the lit row.
  public func pick(in rows: [UsageOverviewRow]) {
    guard let row = rows.first(where: { $0.provider == highlighted }), !row.details.isEmpty else { return }
    toggle(row.provider)
  }
}

/// Where the list opens: above its button, in line with the rows of the sidebar. Places are on the screen, with y going
/// down.
public struct UsageOverviewLayout: Equatable, Sendable {
  public static let width: CGFloat = 330
  /// With the details of an agent and what went wrong with others.
  private static let maxHeight = 480.0
  /// From the window's edge, as the rows of the sidebar are, and from those of the screen.
  private static let margin = 8.0

  /// What the card can take. It is at the bottom of it, and only as high as it has to be.
  public let area: CGRect

  public init(button: CGRect, window: CGRect, screen: CGRect) {
    let bottom = button.minY - ModelMenuLayout.gap
    let height = min(Self.maxHeight, bottom - screen.minY - Self.margin)
    let x = min(max(window.minX, screen.minX) + Self.margin, screen.maxX - Self.margin - Self.width)
    area = CGRect(x: x, y: bottom - height, width: Self.width, height: height)
  }
}
