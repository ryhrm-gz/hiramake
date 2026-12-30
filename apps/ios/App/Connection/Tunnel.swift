import CryptoKit
import Foundation
import HiramakeCore
import Network

/// What the app and its page take for the server: an address on the phone itself, from which all goes to the Mac over
/// TLS. The Mac is known by the certificate that was named in its pairing link, so nothing between the two can read
/// along or take its place, and the page has the same origin wherever the Mac is found.
///
/// All of it is done on `queue`.
nonisolated final class Tunnel: @unchecked Sendable {
  /// Fixed, as the page's storage goes by it.
  static let port = UInt16(Bundle.main.object(forInfoDictionaryKey: "TunnelPort") as? String ?? "") ?? 4120
  static let url = "http://127.0.0.1:\(port)"

  /// Since when the other hosts are tried too, once the last good one was given that much time.
  private static let headStart = 0.3
  private static let patience = 6.0

  private let queue = DispatchQueue(label: "com.hiramake.tunnel")
  private var listener: NWListener?
  private var address: MobileAddress?
  /// The one that answered last, which is tried first.
  private var lastHost: String?
  private var links: [ObjectIdentifier: Link] = [:]
  private let paths = NWPathMonitor()
  private var network: [NWInterface]?

  init() {
    // What went over a network that is gone is lost, but nobody is told.
    paths.pathUpdateHandler = { [weak self] path in
      guard let self else { return }
      let interfaces = path.status == .satisfied ? path.availableInterfaces : []
      defer { network = interfaces }
      if let network, !network.allSatisfy(interfaces.contains) { dropLinks() }
    }
    paths.start(queue: queue)
  }

  /// Leads to the Mac at `address` from now on.
  func open(to address: MobileAddress) {
    queue.async { [self] in
      let isOther = self.address?.key != address.key || self.address?.port != address.port
      self.address = address
      if isOther {
        lastHost = nil
        dropLinks()
      }
      if listener == nil { listen() }
    }
  }

  func close() {
    queue.async { [self] in
      address = nil
      listener?.cancel()
      listener = nil
      dropLinks()
    }
  }

  /// After the app was suspended, as the system may have taken its sockets.
  func renew() {
    queue.async { [self] in
      guard address != nil else { return }
      dropLinks()
      listener?.cancel()
      listener = nil
      listen()
    }
  }

  private func listen() {
    let parameters = NWParameters.tcp
    parameters.allowLocalEndpointReuse = true
    parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: NWEndpoint.Port(rawValue: Self.port)!)
    guard let listener = try? NWListener(using: parameters) else { return listenLater() }
    listener.newConnectionHandler = { [weak self] in self?.accept($0) }
    listener.stateUpdateHandler = { [weak self, weak listener] state in
      guard let self, case .failed = state, self.listener === listener else { return }
      listener?.cancel()
      self.listener = nil
      listenLater()
    }
    listener.start(queue: queue)
    self.listener = listener
  }

  private func listenLater() {
    queue.asyncAfter(deadline: .now() + 0.5) { [weak self] in
      guard let self, address != nil, listener == nil else { return }
      listen()
    }
  }

  private func dropLinks() {
    let dropped = links.values
    links = [:]
    for link in dropped { link.end() }
  }

  /// Someone on the phone wants to talk to the Mac: looks for it at all its hosts, and goes by the first that answers.
  private func accept(_ near: NWConnection) {
    guard let address else { return near.cancel() }
    let link = Link(near: near)
    links[ObjectIdentifier(link)] = link
    link.onEnd = { [weak self, weak link] in link.map { self?.links[ObjectIdentifier($0)] = nil } }
    near.start(queue: queue)
    let hosts = address.hosts.filter { $0 == lastHost } + address.hosts.filter { $0 != lastHost }
    for (index, host) in hosts.enumerated() {
      let isFirst = index == 0 || lastHost == nil
      queue.asyncAfter(deadline: .now() + (isFirst ? 0 : Self.headStart)) { [weak self] in
        guard let self, link.isLooking else { return }
        let far = connection(to: host, of: address)
        link.candidates.append(far)
        far.stateUpdateHandler = { [weak self, weak far] state in
          guard let self, let far else { return }
          switch state {
          case .ready where link.isLooking:
            lastHost = host
            link.join(far)
          // It would wait for the network to change, as for a host that is not in this one.
          case .waiting, .failed:
            far.cancel()
            link.failures += 1
            if link.isLooking, link.failures == hosts.count { link.end() }
          default: break
          }
        }
        far.start(queue: queue)
      }
    }
    queue.asyncAfter(deadline: .now() + Self.patience) { if link.isLooking { link.end() } }
  }

  private func connection(to host: String, of address: MobileAddress) -> NWConnection {
    let tls = NWProtocolTLS.Options()
    sec_protocol_options_set_min_tls_protocol_version(tls.securityProtocolOptions, .TLSv13)
    sec_protocol_options_set_verify_block(
      tls.securityProtocolOptions,
      { _, trust, complete in
        let chain = SecTrustCopyCertificateChain(sec_trust_copy_ref(trust).takeRetainedValue()) as? [SecCertificate]
        complete(chain?.first.map(Self.key) == address.key)
      }, queue)
    let tcp = NWProtocolTCP.Options()
    tcp.noDelay = true
    // The Mac may have gone to sleep.
    tcp.enableKeepalive = true
    tcp.keepaliveIdle = 10
    tcp.keepaliveInterval = 5
    tcp.keepaliveCount = 3
    let port = NWEndpoint.Port(rawValue: address.port)!
    return NWConnection(host: NWEndpoint.Host(host), port: port, using: NWParameters(tls: tls, tcp: tcp))
  }

  /// As `MobileAddress.key` has it.
  private static func key(of certificate: SecCertificate) -> String {
    Data(SHA256.hash(data: SecCertificateCopyData(certificate) as Data)).base64EncodedString()
      .replacing("+", with: "-").replacing("/", with: "_").replacing("=", with: "")
  }
}

/// One connection of the page's or the app's, and the one to the Mac that it goes on in.
private nonisolated final class Link: @unchecked Sendable {
  private let near: NWConnection
  private var far: NWConnection?
  /// Those that may still become `far`.
  var candidates: [NWConnection] = []
  /// How many of them did not reach the Mac.
  var failures = 0
  var onEnd: () -> Void = {}
  private var isOver = false

  init(near: NWConnection) { self.near = near }

  var isLooking: Bool { far == nil && !isOver }

  func join(_ far: NWConnection) {
    self.far = far
    for candidate in candidates where candidate !== far { candidate.cancel() }
    candidates = []
    pump(from: near, to: far)
    pump(from: far, to: near)
  }

  func end() {
    guard !isOver else { return }
    isOver = true
    for connection in [near, far].compactMap(\.self) + candidates { connection.cancel() }
    candidates = []
    onEnd()
  }

  /// Reads on only once the other side has taken what was read, so that a slow one is not flooded.
  private func pump(from source: NWConnection, to target: NWConnection) {
    source.receive(minimumIncompleteLength: 1, maximumLength: 128 * 1024) { [weak self] data, _, isComplete, error in
      guard let self, !isOver else { return }
      let isLast = isComplete || error != nil
      guard let data, !data.isEmpty else { return isLast ? end() : pump(from: source, to: target) }
      target.send(
        content: data,
        completion: .contentProcessed { [weak self] error in
          guard let self else { return }
          if isLast || error != nil { end() } else { pump(from: source, to: target) }
        })
    }
  }
}
