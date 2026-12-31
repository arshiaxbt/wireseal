// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Minimal ambient module declarations so `apps/web` TypeScript typechecking passes cleanly
 * when `@playwright/test`, `@axe-core/playwright`, and `@argos-ci/playwright` are provisioned
 * ephemerally in CI.
 */
declare module '@playwright/test' {
  export interface Locator {
    first(): Locator;
    getByRole(role: string, options?: { name?: string | RegExp; exact?: boolean }): Locator;
    getByText(text: string | RegExp, options?: { exact?: boolean }): Locator;
    click(): Promise<void>;
    fill(value: string): Promise<void>;
    evaluate<R>(fn: (element: HTMLElement) => R): Promise<R>;
    count(): Promise<number>;
    textContent(): Promise<string | null>;
    getAttribute(name: string): Promise<string | null>;
    isVisible(): Promise<boolean>;
    waitFor(options?: { state?: 'attached' | 'detached' | 'visible' | 'hidden'; timeout?: number }): Promise<void>;
  }

  export interface APIResponse {
    status(): number;
    ok(): boolean;
    headers(): Record<string, string>;
    text(): Promise<string>;
  }

  export interface BrowserContext {
    grantPermissions(permissions: string[]): Promise<void>;
    addCookies(
      cookies: Array<{
        name: string;
        value: string;
        url?: string;
        domain?: string;
        path?: string;
      }>,
    ): Promise<void>;
  }

  export interface Route {
    request(): { method(): string; postDataJSON(): unknown };
    continue(): Promise<void>;
    fulfill(options: { json: unknown; status?: number }): Promise<void>;
  }

  export interface Page {
    keyboard: { press(key: string): Promise<void> };
    setViewportSize(size: { width: number; height: number }): Promise<void>;
    emulateMedia(options: {
      colorScheme?: 'dark' | 'light' | 'no-preference' | null;
      reducedMotion?: 'no-preference' | 'reduce' | null;
    }): Promise<void>;
    addInitScript(fn: () => void): Promise<void>;
    route(pattern: string, handler: (route: Route) => Promise<void>): Promise<void>;
    goto(
      url: string,
      options?: { waitUntil?: 'load' | 'domcontentloaded' | 'networkidle' | 'commit'; timeout?: number },
    ): Promise<APIResponse | null>;
    title(): Promise<string>;
    locator(selector: string): Locator;
    getByRole(role: string, options: { name: string | RegExp; exact?: boolean }): Locator;
    on(event: 'console', listener: (message: { type(): string; text(): string }) => void): void;
    on(event: 'pageerror', listener: (error: Error) => void): void;
    evaluate<R>(fn: () => R | Promise<R>): Promise<R>;
    waitForFunction<R>(
      fn: () => R | Promise<R>,
      arg?: unknown,
      options?: { polling?: 'raf' | number; timeout?: number },
    ): Promise<unknown>;
    context(): BrowserContext;
  }

  export interface ExpectMatchers<T> {
    toBe(expected: T): void;
    toEqual(expected: T): void;
    toBeTruthy(): void;
    toBeGreaterThan(expected: number): void;
    toBeLessThan(expected: number): void;
    toBeLessThanOrEqual(expected: number): void;
    toContain(expected: string): void;
    toMatch(expected: RegExp | string): void;
    toBeFocused(): Promise<void>;
    toHaveValue(value: string): Promise<void>;
    toBeVisible(options?: { timeout?: number }): Promise<void>;
    toHaveAttribute(name: string, expected: string): Promise<void>;
    toHaveCount(count: number): Promise<void>;
  }

  export function expect<T>(actual: T, message?: string): ExpectMatchers<T>;

  export interface TestFn {
    use(options: {
      viewport: { width: number; height: number };
      isMobile: boolean;
      hasTouch: boolean;
      reducedMotion: 'reduce';
    }): void;
    (title: string, fn: (args: { page: Page; context: BrowserContext }) => Promise<void> | void): void;
    describe(title: string, fn: () => void): void;
  }

  export const test: TestFn;
  export const devices: Record<string, Record<string, unknown>>;
  export function defineConfig<T extends Record<string, unknown>>(config: T): T;
}

declare module '@axe-core/playwright' {
  import type { Page } from '@playwright/test';

  export interface AxeViolation {
    id: string;
    impact?: 'minor' | 'moderate' | 'serious' | 'critical' | null;
    description: string;
    nodes: Array<{ target: string[] }>;
  }

  export default class AxeBuilder {
    constructor(options: { page: Page });
    withTags(tags: string[]): this;
    analyze(): Promise<{ violations: AxeViolation[] }>;
  }
}

declare module '@argos-ci/playwright' {
  import type { Locator, Page } from '@playwright/test';

  export interface ArgosScreenshotOptions {
    fullPage?: boolean;
    stabilize?: boolean;
    argosCSS?: string;
    disableHover?: boolean;
    hide?: Array<string | Locator>;
    mask?: Array<string | Locator>;
    remove?: Array<string | Locator>;
  }

  export function argosScreenshot(
    page: Page,
    name: string,
    options?: ArgosScreenshotOptions,
  ): Promise<unknown>;
}
