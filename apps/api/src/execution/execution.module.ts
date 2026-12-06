import { Module } from "@nestjs/common"
import { GitHubAppModule } from "../github/github-app.module"
import { EXECUTION, type ExecutionProvider } from "./provider"
import { GceExecutionProvider } from "./gce-provider"
import { MockExecutionProvider } from "./mock-provider"

function executionProvider(): ExecutionProvider {
  return process.env.KLADOS_EXECUTION_PROVIDER === "gce" ? new GceExecutionProvider() : new MockExecutionProvider()
}

@Module({
  imports: [GitHubAppModule],
  providers: [{ provide: EXECUTION, useFactory: executionProvider }],
  exports: [EXECUTION, GitHubAppModule],
})
export class ExecutionModule {}