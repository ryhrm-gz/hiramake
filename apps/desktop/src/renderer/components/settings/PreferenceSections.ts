import type { Html } from "effect/ui/html";
import { type Preferences, SendKey, sendKeyOptions, Theme, themeOptions } from "../../state/Preferences";
import { selectMenu } from "../kit/SelectMenu";
import { SettingsPanelMessage } from "./lib/SettingsPanelModel";
import { SettingsGroup, SettingsRow } from "./SettingsRow";

type H = Html.H<SettingsPanelMessage>;

/** `section`: the key that sends a message. */
export const GeneralSection = (h: H, preferences: Preferences) =>
  SettingsGroup(
    h,
    {},
    SettingsRow(
      h,
      {
        title: "送信キー",
        description:
          preferences.sendKey === "enter"
            ? "メッセージの送信に使うキーです。改行は Shift+Enter です"
            : "メッセージの送信に使うキーです。改行は Enter です",
      },
      selectMenu(h, {
        key: "send-key",
        label: "送信キー",
        labelClass: "sr-only",
        fieldClass: "shrink-0",
        variant: "inline",
        value: preferences.sendKey,
        options: sendKeyOptions,
        onPick: (value) => SettingsPanelMessage.ChangedSendKey({ sendKey: SendKey.make(value as SendKey) }),
      }),
    ),
  );

/** `section`: the app's theme. */
export const AppearanceSection = (h: H, preferences: Preferences) =>
  SettingsGroup(
    h,
    {},
    SettingsRow(
      h,
      { title: "テーマ", description: "「システム」では OS の外観モードに合わせて切り替わります" },
      selectMenu(h, {
        key: "theme",
        label: "テーマ",
        labelClass: "sr-only",
        fieldClass: "shrink-0",
        variant: "inline",
        value: preferences.theme,
        options: themeOptions,
        onPick: (value) => SettingsPanelMessage.ChangedTheme({ theme: Theme.make(value as Theme) }),
      }),
    ),
  );
