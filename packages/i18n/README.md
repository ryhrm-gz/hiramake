# @hiramake/i18n

Single source of truth for all user-facing strings in hiramake (macOS Swift app, Web UI, and Server).

## Adding a new language

1. Add an entry to `locales/languages.json`:
   ```json
   {
     "code": "ko",
     "name": "한국어",
     "locale": "ko-KR",
     "pluralRule": "other-only"
   }
   ```
   Supported `pluralRule` values for Swift: `"one-other"`, `"other-only"`, `"one-other-zero"`, `"slavic"`.
2. Copy `locales/en/` to `locales/<code/>` (`common.json`, `macos.json`, `ios.json`, `web.json`, `server.json`, and the prompts in `prompts/`) and translate every value, keeping `{placeholder}` names intact.
   - Plural entries use CLDR categories (`zero`, `one`, `two`, `few`, `many`, `other`; `"other"` is required).
   - Array entries are lists of strings (such as Settings search terms).
3. Run `bun run i18n` to regenerate `src/catalog.generated.ts` and, in `packages/swift/Sources/HiramakeCore`, `Strings.swift` and `BuiltInPrompts.swift`, then verify with `bun run test` and `bun run test:swift`.

## Prompts

`locales/<lang>/prompts/<prompt>.<part>.md` files hold the built-in prompts that hiramake sends to agents, which users can edit in Settings. Each prompt's parts and variables are defined by `PromptLayouts` in `packages/protocol/src/prompts.ts`. `bun run i18n` fails unless every language has the same parts as `en`, with the same variables in each. The server substitutes the variable values (`apps/server/src/providers/promptText.ts`).
