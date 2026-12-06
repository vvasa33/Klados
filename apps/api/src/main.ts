import "reflect-metadata"
import { NestFactory } from "@nestjs/core"
import { AppModule } from "./app.module"
import { webOrigins } from "./auth/web-origins"

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { rawBody: true })
  app.enableCors({
    origin: webOrigins(),
    methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
  })
  await app.listen(process.env.PORT ?? 3001)
}

void bootstrap()
