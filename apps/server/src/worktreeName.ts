const adjectives = [
  "amber", "ancient", "autumn", "bold", "brave", "bright", "brisk", "calm", "clever", "cosmic",
  "crimson", "crisp", "curious", "dapper", "daring", "distant", "eager", "early", "electric", "fancy",
  "fearless", "gentle", "golden", "graceful", "happy", "hidden", "humble", "icy", "jolly", "keen",
  "kind", "lively", "lucky", "lunar", "mellow", "merry", "mighty", "misty", "nimble", "noble",
  "patient", "playful", "polite", "proud", "quick", "quiet", "radiant", "rapid", "royal", "rustic",
  "shiny", "silent", "silver", "sleepy", "smooth", "snowy", "solar", "steady", "sunny", "swift",
  "tidy", "vivid", "warm", "wise",
]

const nouns = [
  "acorn", "anchor", "badger", "bamboo", "beacon", "birch", "bison", "breeze", "brook", "canyon",
  "cedar", "cliff", "clover", "comet", "coral", "crane", "dolphin", "eagle", "ember", "falcon",
  "fern", "finch", "fjord", "forest", "fox", "galaxy", "garden", "glacier", "harbor", "heron",
  "island", "jaguar", "juniper", "koala", "lagoon", "lantern", "lemur", "lotus", "maple", "meadow",
  "meteor", "nebula", "ocean", "orchid", "otter", "owl", "panda", "pebble", "pine", "planet",
  "prairie", "raven", "reef", "river", "robin", "salmon", "sparrow", "summit", "thunder", "tiger",
  "tulip", "valley", "willow", "wolf",
]

const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789"

/** `<word>-<word>-<6 letters or digits>`, such as `brave-otter-x3k9q2`. */
export const randomWorktreeName = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(8))
  const pick = <A>(items: ArrayLike<A>, at: number): A => items[bytes[at]! % items.length]!
  const suffix = Array.from({ length: 6 }, (_, i) => pick(alphabet, i + 2)).join("")
  return `${pick(adjectives, 0)}-${pick(nouns, 1)}-${suffix}`
}
