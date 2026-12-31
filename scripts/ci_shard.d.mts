export interface ShardItem {
  file: string;
  estimateMs: number;
}

export interface ShardBucket {
  files: string[];
  estimatedMs: number;
}

export declare function balanceShards(files: ShardItem[], count: number): ShardBucket[];
