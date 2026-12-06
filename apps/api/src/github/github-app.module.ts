import { Module } from "@nestjs/common"
import { GitHubAppService } from "./github-app.service"

@Module({ providers: [GitHubAppService], exports: [GitHubAppService] })
export class GitHubAppModule {}