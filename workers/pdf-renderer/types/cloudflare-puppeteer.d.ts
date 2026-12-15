declare module "@cloudflare/puppeteer" {
  export interface BrowserWorker {
    fetch(input: Request | string, init?: RequestInit): Promise<Response>
  }

  export interface HTTPRequest {
    url(): string
    abort(errorCode?: string): Promise<void>
    continue(): Promise<void>
  }

  export interface Page {
    setDefaultNavigationTimeout(timeout: number): void
    setDefaultTimeout(timeout: number): void
    setJavaScriptEnabled(enabled: boolean): Promise<void>
    setBypassServiceWorker(bypass: boolean): Promise<void>
    setRequestInterception(enabled: boolean): Promise<void>
    on(event: "request", handler: (request: HTTPRequest) => void): this
    emulateMediaType(type: "print" | "screen" | null): Promise<void>
    setContent(
      html: string,
      options?: { waitUntil?: "domcontentloaded"; timeout?: number }
    ): Promise<void>
    evaluate<Result>(callback: () => Result | Promise<Result>): Promise<Result>
    waitForFunction(
      callback: () => boolean,
      options?: { timeout?: number }
    ): Promise<unknown>
    pdf(options: {
      width: string
      height: string
      printBackground: boolean
      preferCSSPageSize: boolean
      margin: { top: string; right: string; bottom: string; left: string }
    }): Promise<Uint8Array>
    close(): Promise<void>
  }

  export interface Browser {
    newPage(): Promise<Page>
    close(): Promise<void>
  }

  export type Launch = (browserWorker: BrowserWorker) => Promise<Browser>

  const puppeteer: { launch: Launch }
  export default puppeteer
}
