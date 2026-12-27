declare module "*.css" {
  const text: string;
  export default text;
}

/** A script for a page, which the server only passes on. */
declare module "*/chart.js" {
  const text: string;
  export default text;
}
