export type StockPhotoCandidate = {
  blob: Blob;
  fileName: string;
  sourceUrl: string;
};

export type StockPhotoRequest = {
  query: string;
  limit: number;
};

export interface StockPhotoProvider {
  readonly id: string;
  readonly label: string;
  fetchStockPhotos(input: StockPhotoRequest): Promise<StockPhotoCandidate[]>;
}
