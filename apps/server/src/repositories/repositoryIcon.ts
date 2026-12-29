import type { RepositoryIcon } from "@hiramake/protocol";

const PNG_URL = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** The icon is part of the repository wherever that is told, so it has to be small. The app's is some 10,000 long. */
const MAX_PNG_URL_CHARS = 100_000;
/** An emoji of a whole family is 25 long with all its parts. */
const MAX_CHARACTER_LENGTH = 40;

const characters = new Intl.Segmenter();

export const isRepositoryIcon = (icon: NonNullable<RepositoryIcon>): boolean => {
  if (icon.length > MAX_PNG_URL_CHARS) return false;
  const png = PNG_URL.exec(icon)?.[1];
  if (png !== undefined) return Buffer.from(png, "base64").subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE);
  return icon.length <= MAX_CHARACTER_LENGTH && icon.trim() !== "" && [...characters.segment(icon)].length === 1;
};
