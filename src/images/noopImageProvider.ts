import { FoundImage, ImageProvider } from "./imageAdapter";

/** No provider configured -- every search returns null, never a fabricated or placeholder result. See imageAdapter.ts. */
export class NoopImageProvider implements ImageProvider {
  name = "none";
  async search(_query: string): Promise<FoundImage | null> {
    return null;
  }
}
