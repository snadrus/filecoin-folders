/** The open private volume's share-link makers, set when a private volume opens; null otherwise. */
export type PrivateShareMaker = (path: string, base: string) => Promise<string>;
export type PrivateFolderShareMaker = (base: string, path?: string) => Promise<string>;

let maker: PrivateShareMaker | null = null;
let folderMaker: PrivateFolderShareMaker | null = null;

export function setPrivateShareMaker(next: PrivateShareMaker | null): void {
  maker = next;
}

export function privateShareMaker(): PrivateShareMaker | null {
  return maker;
}

export function setPrivateFolderShareMaker(next: PrivateFolderShareMaker | null): void {
  folderMaker = next;
}

export function privateFolderShareMaker(): PrivateFolderShareMaker | null {
  return folderMaker;
}
