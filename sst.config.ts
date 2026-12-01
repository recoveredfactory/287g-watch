/// <reference path="./.sst/platform/config.d.ts" />

export default $config({
  app(input) {
    const isProdStage = ["prod", "production"].includes(input?.stage);
    return {
      name: "tracking-287g",
      removal: isProdStage ? "retain" : "remove",
      protect: isProdStage,
      home: "aws",
    };
  },
  async run() {
    const isProdStage = ["prod", "production"].includes($app.stage);
    const isStagingStage = ["staging", "stage"].includes($app.stage);

    const localEnv = await (async () => {
      try {
        const { readFileSync, existsSync } = await import("node:fs");
        const { resolve } = await import("node:path");
        const envPath = resolve(process.cwd(), ".env");
        if (!existsSync(envPath)) return {};
        const contents = readFileSync(envPath, "utf-8");
        const parsed: Record<string, string> = {};
        for (const line of contents.split(/\r?\n/)) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith("#")) continue;
          const idx = trimmed.indexOf("=");
          if (idx === -1) continue;
          const key = trimmed.slice(0, idx).trim();
          let value = trimmed.slice(idx + 1).trim();
          if (
            (value.startsWith('"') && value.endsWith('"')) ||
            (value.startsWith("'") && value.endsWith("'"))
          ) {
            value = value.slice(1, -1);
          }
          parsed[key] = value;
        }
        return parsed;
      } catch {
        return {};
      }
    })();

    const env = { ...process.env, ...localEnv };

    const webDomain = isProdStage
      ? env.WEB_DOMAIN
      : isStagingStage
        ? env.WEB_STAGING_DOMAIN
        : undefined;

    // Custom origin request policy: forwards selected viewer headers (NOT Host,
    // because Lambda Function URLs reject mismatched Host) plus the CloudFront-
    // Viewer-Country/Region headers that /api/geo reads. `whitelist` is the only
    // mode that can both omit Host and add CloudFront-* headers — `allExcept`
    // can't add them, `allViewerAndWhitelistCloudFront` always forwards Host,
    // and CloudFront Functions can't strip Host (it's read-only in viewer-
    // request). Cookies and query strings forwarded separately below.
    const webOriginRequest = new aws.cloudfront.OriginRequestPolicy(
      "WebOriginRequest",
      {
        name: `${$app.name}-${$app.stage}-web`,
        comment:
          "All cookies/query, viewer headers except Host, plus CloudFront geo",
        cookiesConfig: { cookieBehavior: "all" },
        queryStringsConfig: { queryStringBehavior: "all" },
        headersConfig: {
          headerBehavior: "whitelist",
          headers: {
            // `accept-encoding` is intentionally omitted — CloudFront rejects it
            // in custom origin request policies ("not allowed") because it manages
            // compression negotiation itself via the cache policy's gzip/brotli
            // toggles. Trying to add it returns InvalidArgument at deploy time.
            items: [
              "accept",
              "accept-language",
              "content-type",
              "origin",
              "referer",
              "user-agent",
              // SST's auto-deployed viewer-request CloudFront Function copies
              // the viewer Host into x-forwarded-host so the svelte-kit-sst
              // Lambda handler can promote it back to `host` on the SSR side.
              // Without forwarding this, event.url.host becomes the Lambda
              // Function URL, and SSR fetches to /data/* miss S3.
              "x-forwarded-host",
              "cloudfront-viewer-country",
              "cloudfront-viewer-country-region",
            ],
          },
        },
      },
    );

    // Public bucket for the downloadable map assets (video/gif/png archive).
    // Served via direct S3 URLs — no custom domain, no CloudFront — to avoid
    // adding to the account's cache-policy quota and to keep the big files out
    // of the site deploy. `pnpm publish:map-assets` uploads a `-latest` copy
    // (linked from the licensing page) plus an immutable dated-hash archive
    // copy per ICE release. See packages/web/scripts/publish-map-assets.mjs.
    const mapArchive = new sst.aws.Bucket("MapArchive", { access: "public" });

    // SES identity for the social-posting pipeline's notifications (#190),
    // managed in IaC instead of hand-verified in the console. Set
    // NOTIFY_EMAIL_SENDER to a single address (e.g. alerts@recoveredfactory.net
    // → SST sends a one-time confirmation email) or a domain (→ SST manages the
    // DNS verification records). Skipped when unset, so a deploy never requires
    // it; social-notify.mjs reads `Resource.Notify.sender`. The address/domain
    // must clear the SES sandbox (verified, or production access) to send.
    const notifyEmail = env.NOTIFY_EMAIL_SENDER
      ? new sst.aws.Email("Notify", { sender: env.NOTIFY_EMAIL_SENDER })
      : undefined;

    // SST 3.19 hardcodes the SvelteKit warmer to nodejs20.x (end-of-life) and
    // exposes no transform for it, so bump it here alongside the server. #295
    $transform(sst.aws.Function, (args) => {
      if (args.runtime === "nodejs20.x") args.runtime = "nodejs22.x";
    });

    new sst.aws.SvelteKit("Web", {
      path: "packages/web",
      domain: webDomain,
      server: { runtime: "nodejs22.x" },
      warm: isProdStage ? 1 : 0,
      // S3 has no type for .geojson, so the files went up as application/octet-stream, which CloudFront will not
      // compress: 4 MB of map outlines per first visit instead of under 1 (#401). The cache header restates SST's
      // default for unversioned files, which an entry here would otherwise drop.
      assets: {
        fileOptions: [{ files: "**/*.geojson", contentType: "application/json;charset=UTF-8", cacheControl: "public,max-age=0,s-maxage=86400,stale-while-revalidate=86400" }],
      },
      link: [mapArchive, ...(notifyEmail ? [notifyEmail] : [])],
      environment: {
        PUBLIC_STAGE: $app.stage,
        PUBLIC_MAP_ASSETS_URL: $interpolate`https://${mapArchive.domain}`,
      },
      transform: {
        cdn: {
          transform: {
            distribution: (args) => {
              (args.defaultCacheBehavior as any).originRequestPolicyId =
                webOriginRequest.id;
            },
          },
        },
      },
    });

    // MCP server (#381): its own function behind its own CloudFront distribution
    // at mcp.<site domain>, so a spike, a slow call or a crash there never
    // touches the site, and the two deploy and alarm separately. The function
    // bundles no data: it fetches the site's public /data/dist files and
    // provenance.json at cold start and re-checks every few minutes
    // (packages/mcp/src/loader.ts). Every stage deploys it: a gate in the local
    // .env was invisible to CI, whose next prod deploy would have deleted it (#434).
    const siteOrigin = webDomain ? `https://${webDomain}` : "https://287g.recoveredfactory.net";

    // Alarm and budget notifications go here; skipped when unset so a deploy
    // never requires it. Use an address that clears the SES/SNS confirmation.
    const alerts = env.ALERT_EMAIL ? new aws.sns.Topic("McpAlerts") : undefined;
    if (alerts && env.ALERT_EMAIL) {
      new aws.sns.TopicSubscription("McpAlertsEmail", { topic: alerts.arn, protocol: "email", endpoint: env.ALERT_EMAIL });
    }

    // The Router's CloudFront distribution forwards every viewer header but
    // Host (Managed-AllViewerExceptHostHeader), so the three MCP headers reach
    // the function without a custom origin request policy or quota change.
    const mcpRouter = new sst.aws.Router("McpRouter", {
      ...(webDomain ? { domain: `mcp.${webDomain}` } : {}),
    });

    const mcp = new sst.aws.Function("Mcp", {
      handler: "packages/mcp/src/handler.handler",
      runtime: "nodejs22.x",
      memory: "1024 MB",
      timeout: "60 seconds",
      // Browsers are not a client; Origin is checked in the handler instead.
      url: { cors: false, router: { instance: mcpRouter } },
      // Cost backstop, not rate limiting of people: well above any human or
      // LLM client's pace, so it only bites a runaway caller. VSR's cap of 2
      // turned away real requests daily. Cold start stays short because the
      // bundle is the SDK plus the tools; measure on staging before lowering.
      concurrency: { reserved: 10 },
      logging: { retention: "2 weeks" },
      environment: {
        MCP_SITE_ORIGIN: siteOrigin,
        MCP_STAGE: $app.stage,
        // One Umami event per tool call (tool name, duration, error class; never
        // arguments), into the site's own Umami website under the mcp.* hostnames
        // (#478). See packages/mcp/src/analytics.ts.
        MCP_UMAMI_WEBSITE_ID: env.MCP_UMAMI_WEBSITE_ID || "5e257c41-7b94-419c-8f4a-d1ce88f7d112",
      },
      // Activate `Service` as a cost allocation tag once (Billing console) so
      // the budget below can filter to this function alone.
      tags: { Service: "mcp" },
    });

    const alarm = (name: string, metricName: string, threshold: number, description: string) =>
      new aws.cloudwatch.MetricAlarm(name, {
        namespace: "AWS/Lambda",
        metricName,
        dimensions: { FunctionName: mcp.name },
        statistic: "Sum",
        period: 300,
        evaluationPeriods: 1,
        threshold,
        comparisonOperator: "GreaterThanThreshold",
        treatMissingData: "notBreaching",
        alarmDescription: description,
        alarmActions: alerts ? [alerts.arn] : [],
        okActions: alerts ? [alerts.arn] : [],
        tags: { Service: "mcp" },
      });
    alarm("McpThrottles", "Throttles", 0, "The MCP function hit its concurrency cap: real users may be refused. Raise the cap or look for abuse.");
    alarm("McpErrors", "Errors", 5, "More than five MCP invocation errors in five minutes (data fetch failing, or a crash).");
    alarm("McpInvocations", "Invocations", 3000, "More than 3,000 MCP calls in five minutes, far above any newsroom's pace: look at the logs.");

    // Scoped to the function's tag, not the account (VSR's covered everything).
    if (env.ALERT_EMAIL) {
      new aws.budgets.Budget("McpBudget", {
        budgetType: "COST",
        limitAmount: env.MCP_BUDGET_USD ?? "20",
        limitUnit: "USD",
        timeUnit: "MONTHLY",
        costFilters: [{ name: "TagKeyValue", values: ["user:Service$mcp"] }],
        notifications: [
          { comparisonOperator: "GREATER_THAN", threshold: 80, thresholdType: "PERCENTAGE", notificationType: "ACTUAL", subscriberEmailAddresses: [env.ALERT_EMAIL] },
          { comparisonOperator: "GREATER_THAN", threshold: 100, thresholdType: "PERCENTAGE", notificationType: "FORECASTED", subscriberEmailAddresses: [env.ALERT_EMAIL] },
        ],
      });
    }
  },
});
