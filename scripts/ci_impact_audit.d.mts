export interface JobPlan {
  runStatic: boolean;
  runUnit: boolean;
  runIntegration: boolean;
  runMigration: boolean;
  runSecurity: boolean;
  runVisual: boolean;
  runE2e: boolean;
  runBuild: boolean;
  fullPipeline: boolean;
  integrationShardCount: number;
  e2eShardCount: number;
  integrationShards: number[];
  e2eShards: number[];
}

export interface ImpactClassification {
  labels: string[];
  requiredChecks: string[];
  affectedUnit: string[];
  affectedIntegration: string[];
  affectedE2e: string[];
  affectedVisual: string[];
  verifyFiles: string[];
  jobPlan?: JobPlan;
}

export declare function classifyFiles(files: string[]): ImpactClassification;
export declare function buildJobPlan(
  files: string[],
  classification: ImpactClassification,
): JobPlan;
