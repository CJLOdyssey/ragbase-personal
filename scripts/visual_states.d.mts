import type { Page } from '@playwright/test';

export declare const triggers: Record<
  string,
  (ctx: { page: Page; baseUrl: string }) => Promise<void>
>;
export default triggers;
