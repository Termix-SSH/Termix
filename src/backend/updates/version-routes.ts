import type { Express, RequestHandler } from "express";
import { loadedPlugins } from "../plugins/loaded.js";
import { databaseLogger } from "../logging/logger.js";
import { getLocalVersion } from "../utils/app-version.js";
import {
  fetchGitHubAPI,
  fetchLatestRelease,
  isPrereleaseVersion,
  publishedReleases,
  REPO_NAME,
  REPO_OWNER,
  UpdateCheckError,
  updateStatus,
} from "./latest-release.js";
import {
  getCoreChannel,
  getStoredCoreChannel,
  parseChannel,
  setCoreChannel,
} from "./update-channel.js";
import { getRequestBaseUrlWithForceHTTPS } from "../http/request-origin.js";
import { openApiEnabled, servedSpec } from "../openapi-served.js";
import type { GitHubRelease } from "../../types/index.js";

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

export function registerVersionRoutes(
  app: Express,
  authenticateJWT: RequestHandler,
  requireAdmin: RequestHandler,
): void {
  /**
   * @openapi
   * /version/openapi.json:
   *   get:
   *     summary: This server's API spec
   *     description: The OpenAPI spec of core and every plugin that is on, at the versions this server runs, with servers set to this server's address. Only when the SERVE_OPENAPI environment variable is "true". Needs a signed in user or an API key.
   *     tags:
   *       - General
   *     responses:
   *       200:
   *         description: The merged OpenAPI document.
   *       404:
   *         description: Serving the spec is turned off.
   */
  app.get("/version/openapi.json", authenticateJWT, (req, res) => {
    if (!openApiEnabled()) {
      return res.status(404).json({ error: "Not found" });
    }
    try {
      const plugins = loadedPlugins()
        .list()
        .map((plugin) => ({
          id: plugin.id,
          dir: plugin.dir,
          state: plugin.state,
        }));
      res.json(
        servedSpec(
          plugins,
          getRequestBaseUrlWithForceHTTPS(req),
          getLocalVersion() ?? "0.0.0",
        ),
      );
    } catch (error) {
      databaseLogger.error("Failed to build the API spec", error, {
        operation: "openapi_served",
      });
      res.status(500).json({ error: "Failed to build the API spec" });
    }
  });

  /**
   * @openapi
   * /version:
   *   get:
   *     summary: Get version information
   *     description: Returns the running instance's version in localVersion. When the update check succeeds, remoteVersion is the newest GitHub release on the instance's update channel. Remote fields are omitted when the check is disabled, fails, or returns an unparseable release tag.
   *     tags:
   *       - General
   *     parameters:
   *       - in: query
   *         name: checkRemote
   *         description: Set to false to return only localVersion and status without contacting GitHub.
   *         schema:
   *           type: boolean
   *           default: true
   *     responses:
   *       200:
   *         description: Version information.
   *         content:
   *           application/json:
   *             schema:
   *               type: object
   *               required:
   *                 - localVersion
   *                 - status
   *               properties:
   *                 localVersion:
   *                   type: string
   *                   description: Version of the running instance. Use this field for client compatibility checks.
   *                   example: 26.10.0
   *                 status:
   *                   type: string
   *                   description: Update comparison result, update_check_disabled when explicitly disabled, or unknown when the remote lookup fails or the release tag cannot be parsed.
   *                   enum: [up_to_date, beta, requires_update, update_check_disabled, unknown]
   *                 channel:
   *                   type: string
   *                   enum: [stable, beta]
   *                   description: The update channel the check used. Always beta on a beta build.
   *                 remoteVersion:
   *                   type: string
   *                   description: Newest release version on the channel. Present only when the update check succeeds.
   *                   example: 26.10.0
   *                 latest_release:
   *                   type: object
   *                   description: GitHub release metadata. Present only when the update check succeeds.
   *                   properties:
   *                     tag_name:
   *                       type: string
   *                     name:
   *                       type: string
   *                       nullable: true
   *                     published_at:
   *                       type: string
   *                       format: date-time
   *                       nullable: true
   *                     html_url:
   *                       type: string
   *                       format: uri
   *                     prerelease:
   *                       type: boolean
   *       404:
   *         description: Local version not set.
   */
  app.get("/version", authenticateJWT, async (req, res) => {
    const localVersion = getLocalVersion();

    if (!localVersion) {
      databaseLogger.error("No version information available", undefined, {
        operation: "version_check",
      });
      return res.status(404).send("Local Version Not Set");
    }

    if (req.query.checkRemote === "false") {
      return res.json({ localVersion, status: "update_check_disabled" });
    }

    try {
      const channel = await getCoreChannel(localVersion);
      const latest = await fetchLatestRelease(channel);

      if (!latest) {
        databaseLogger.warn("Remote version not found in GitHub response", {
          operation: "version_check",
          channel,
        });
        return res.json({ localVersion, status: "unknown", channel });
      }

      res.json({
        status: updateStatus(localVersion, latest.version),
        channel,
        localVersion,
        remoteVersion: latest.version,
        latest_release: {
          tag_name: latest.tagName,
          name: latest.name,
          published_at: latest.publishedAt,
          html_url: latest.url,
          prerelease: latest.prerelease,
        },
      });
    } catch (err) {
      if (!(err instanceof UpdateCheckError)) {
        databaseLogger.error("Version check failed", err, {
          operation: "version_check",
        });
      }
      res.json({ localVersion, status: "unknown" });
    }
  });

  /**
   * @openapi
   * /version/channel:
   *   get:
   *     summary: Get the update channel
   *     description: Which Termix releases this instance is told about. A beta build always reports beta; stored is the admin's choice for stable builds.
   *     tags:
   *       - General
   *     responses:
   *       200:
   *         description: The channel.
   *         content:
   *           application/json:
   *             schema:
   *               type: object
   *               properties:
   *                 channel:
   *                   type: string
   *                   enum: [stable, beta]
   *                 stored:
   *                   type: string
   *                   enum: [stable, beta]
   *                 runningBeta:
   *                   type: boolean
   *   put:
   *     summary: Set the update channel
   *     description: Admin only. Switches which Termix releases update checks and the Updates page offer. It does not change the running build.
   *     tags:
   *       - General
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [channel]
   *             properties:
   *               channel:
   *                 type: string
   *                 enum: [stable, beta]
   *     responses:
   *       200:
   *         description: The channel after the change.
   *       400:
   *         description: Not a known channel.
   */
  app.get("/version/channel", authenticateJWT, async (_req, res) => {
    try {
      const localVersion = getLocalVersion();
      res.json({
        channel: await getCoreChannel(localVersion),
        stored: await getStoredCoreChannel(),
        runningBeta: isPrereleaseVersion(localVersion ?? undefined),
      });
    } catch (error) {
      databaseLogger.error("Failed to read the update channel", error, {
        operation: "update_channel",
      });
      res.status(500).json({ error: "Failed to read the update channel" });
    }
  });

  app.put("/version/channel", requireAdmin, async (req, res) => {
    const channel = parseChannel(req.body?.channel);
    if (!channel) {
      return res.status(400).json({ error: "channel must be stable or beta" });
    }
    try {
      await setCoreChannel(channel);
      const localVersion = getLocalVersion();
      res.json({
        channel: await getCoreChannel(localVersion),
        stored: channel,
        runningBeta: isPrereleaseVersion(localVersion ?? undefined),
      });
    } catch (error) {
      databaseLogger.error("Failed to save the update channel", error, {
        operation: "update_channel",
      });
      res.status(500).json({ error: "Failed to save the update channel" });
    }
  });

  /**
   * @openapi
   * /version/releases:
   *   get:
   *     summary: Get the newest stable and beta releases
   *     description: The newest stable Termix release and the newest beta, if one is newer than stable, for the Updates page.
   *     tags:
   *       - General
   *     responses:
   *       200:
   *         description: The releases. Either may be null. checked is false when GitHub could not be asked, for example without internet access.
   *       500:
   *         description: The releases could not be read.
   */
  app.get("/version/releases", authenticateJWT, async (_req, res) => {
    try {
      const [stable, newest] = await Promise.all([
        fetchLatestRelease("stable"),
        fetchLatestRelease("beta"),
      ]);
      res.json({
        localVersion: getLocalVersion(),
        stable,
        beta: newest?.prerelease ? newest : null,
        checked: true,
      });
    } catch (error) {
      if (error instanceof UpdateCheckError) {
        return res.json({
          localVersion: getLocalVersion(),
          stable: null,
          beta: null,
          checked: false,
        });
      }
      databaseLogger.error("Failed to read releases", error, {
        operation: "version_releases",
      });
      res.status(500).json({ error: "Failed to read releases" });
    }
  });

  /**
   * @openapi
   * /releases/rss:
   *   get:
   *     summary: Get releases in RSS format
   *     description: Returns the latest releases from the GitHub repository in an RSS-like JSON format.
   *     tags:
   *       - General
   *     parameters:
   *       - in: query
   *         name: page
   *         schema:
   *           type: integer
   *         description: The page number of the releases to fetch.
   *       - in: query
   *         name: per_page
   *         schema:
   *           type: integer
   *         description: The number of releases to fetch per page.
   *     responses:
   *       200:
   *         description: Releases in RSS format.
   *       500:
   *         description: Failed to generate RSS format.
   */
  app.get("/releases/rss", authenticateJWT, async (req, res) => {
    try {
      // Every pair is kept in memory for a while, so there are only so many.
      const page = clamp(parseInt(req.query.page as string) || 1, 1, 50);
      const per_page = clamp(
        parseInt(req.query.per_page as string) || 20,
        1,
        100,
      );
      const cacheKey = `releases_rss_${page}_${per_page}`;

      const releasesData = await fetchGitHubAPI<GitHubRelease[]>(
        `/repos/${REPO_OWNER}/${REPO_NAME}/releases?page=${page}&per_page=${per_page}`,
        cacheKey,
      );

      const rssItems = publishedReleases(releasesData.data).map((release) => ({
        id: release.id,
        title: release.name || release.tag_name,
        description: release.body,
        link: release.html_url,
        pubDate: release.published_at,
        version: release.tag_name,
        isPrerelease: release.prerelease,
        isDraft: release.draft,
        assets: release.assets.map((asset) => ({
          name: asset.name,
          size: asset.size,
          download_count: asset.download_count,
          download_url: asset.browser_download_url,
        })),
      }));

      const response = {
        feed: {
          title: `${REPO_NAME} Releases`,
          description: `Latest releases from ${REPO_NAME} repository`,
          link: `https://github.com/${REPO_OWNER}/${REPO_NAME}/releases`,
          updated: new Date().toISOString(),
        },
        items: rssItems,
        total_count: rssItems.length,
        cached: releasesData.cached,
        cache_age: releasesData.cache_age,
      };

      res.json(response);
    } catch (error) {
      if (!(error instanceof UpdateCheckError)) {
        databaseLogger.error("Failed to generate RSS format", error, {
          operation: "rss_releases",
        });
      }
      res.status(500).json({
        error: "Failed to generate RSS format",
      });
    }
  });
}
