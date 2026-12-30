// Written by `assets.ts` from `apps/web/src/styles/theme.css`, which says what each color is for.
import SwiftUI

/// SwiftUI asks for a color on whatever thread it draws on, so none of this is the main actor's.
nonisolated enum Flexoki {
  static let bg = color(light: 0xfffcf0, dark: 0x100f0f)
  static let bg2 = color(light: 0xf2f0e5, dark: 0x1c1b1a)
  static let side = color(light: 0xf2f0e5, dark: 0x100f0f)
  static let side2 = color(light: 0xe6e4d9, dark: 0x1c1b1a)
  static let side3 = color(light: 0xdad8ce, dark: 0x282726)
  static let ui = color(light: 0xe6e4d9, dark: 0x282726)
  static let ui2 = color(light: 0xdad8ce, dark: 0x343331)
  static let ui3 = color(light: 0xcecdc3, dark: 0x403e3c)
  static let tx = color(light: 0x100f0f, dark: 0xcecdc3)
  static let tx2 = color(light: 0x6f6e69, dark: 0x878580)
  static let tx3 = color(light: 0xb7b5ac, dark: 0x575653)
  static let re = color(light: 0xaf3029, dark: 0xd14d41)
  static let or = color(light: 0xbc5215, dark: 0xda702c)
  static let ye = color(light: 0xad8301, dark: 0xd0a215)
  static let gr = color(light: 0x66800b, dark: 0x879a39)
  static let cy = color(light: 0x24837b, dark: 0x3aa99f)
  static let bl = color(light: 0x205ea6, dark: 0x4385be)
  static let pu = color(light: 0x5e409d, dark: 0x8b7ec8)
  static let ma = color(light: 0xa02f6f, dark: 0xce5d97)
  static let reBg = color(light: 0xffe1d5, dark: 0x261312)
  static let reBg2 = color(light: 0xffcabb, dark: 0x3e1715)
  static let reUi = color(light: 0xf89a8a, dark: 0x6c201c)
  static let reTx = color(light: 0x6c201c, dark: 0xf89a8a)
  static let orBg = color(light: 0xffe7ce, dark: 0x27180e)
  static let orBg2 = color(light: 0xfed3af, dark: 0x40200d)
  static let orUi = color(light: 0xf9ae77, dark: 0x71320d)
  static let orTx = color(light: 0x71320d, dark: 0xf9ae77)
  static let yeBg = color(light: 0xfaeec6, dark: 0x241e08)
  static let yeBg2 = color(light: 0xf6e2a0, dark: 0x3a2d04)
  static let yeUi = color(light: 0xeccb60, dark: 0x664d01)
  static let yeTx = color(light: 0x664d01, dark: 0xeccb60)
  static let grBg = color(light: 0xedeecf, dark: 0x1a1e0c)
  static let grBg2 = color(light: 0xdde2b2, dark: 0x252d09)
  static let grUi = color(light: 0xbec97e, dark: 0x3d4c07)
  static let grTx = color(light: 0x3d4c07, dark: 0xbec97e)
  static let cyBg = color(light: 0xddf1e4, dark: 0x101f1d)
  static let cyBg2 = color(light: 0xbfe8d9, dark: 0x122f2c)
  static let cyUi = color(light: 0x87d3c3, dark: 0x164f4a)
  static let cyTx = color(light: 0x164f4a, dark: 0x87d3c3)
  static let blBg = color(light: 0xe1eceb, dark: 0x101a24)
  static let blBg2 = color(light: 0xc6dde8, dark: 0x12253b)
  static let blUi = color(light: 0x92bfdb, dark: 0x163b66)
  static let blTx = color(light: 0x163b66, dark: 0x92bfdb)
  static let puBg = color(light: 0xf0eaec, dark: 0x1a1623)
  static let puBg2 = color(light: 0xe2d9e9, dark: 0x261c39)
  static let puUi = color(light: 0xc4b9e0, dark: 0x3c2a62)
  static let puTx = color(light: 0x3c2a62, dark: 0xc4b9e0)
  static let maBg = color(light: 0xfee4e5, dark: 0x24131d)
  static let maBg2 = color(light: 0xfccfda, dark: 0x39172b)
  static let maUi = color(light: 0xf4a4c2, dark: 0x641f46)
  static let maTx = color(light: 0x641f46, dark: 0xf4a4c2)

  private static func color(light: Int, dark: Int) -> Color {
    Color(
      uiColor: UIColor { @Sendable traits in
        let rgb = traits.userInterfaceStyle == .dark ? dark : light
        let part = { (shift: Int) in CGFloat(rgb >> shift & 0xff) / 255 }
        return UIColor(red: part(16), green: part(8), blue: part(0), alpha: 1)
      })
  }
}
