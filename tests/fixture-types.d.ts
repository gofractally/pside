declare module "*.ts?raw" {
  const source: string;
  export default source;
}
declare module "*.ts?bytes" {
  const contents: Uint8Array;
  export default contents;
}
