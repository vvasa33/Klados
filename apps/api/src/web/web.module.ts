import { Module } from "@nestjs/common"
import { TenancyModule } from "../tenancy.module"
import { FakeWebProvider } from "./fake-web-provider"
import { FirecrawlWebProvider } from "./firecrawl-provider"
import { WEB_PROVIDER } from "./web-provider"
import { WebService } from "./web.service"

let fakeWebProvider: FakeWebProvider | undefined

export function getFakeWebProviderForTests() {
  return fakeWebProvider
}

function createWebProvider() {
  const isProduction = process.env.NODE_ENV === "production"
  if (!isProduction && process.env.KLADOS_FAKE_WEB === "1") {
    fakeWebProvider = new FakeWebProvider()
    return fakeWebProvider
  }
  return new FirecrawlWebProvider(process.env.FIRECRAWL_API_KEY ?? "")
}

@Module({
  imports: [TenancyModule],
  providers: [
    WebService,
    { provide: WEB_PROVIDER, useFactory: createWebProvider },
  ],
  exports: [WebService],
})
export class WebModule {}