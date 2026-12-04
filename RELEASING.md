# Releasing

The first version (`0.0.1`) was published manually. Later releases use npm
Trusted Publishing (OIDC) from GitHub Actions; no long-lived npm token is
stored in the repository or in GitHub Secrets.

## One-time npm configuration

1. Open <https://www.npmjs.com/package/img-mcp-server/access>.
2. Under **Trusted publishing**, add a **GitHub Actions** publisher.
3. Use these values:
   - Organization or user: `ztxtxwd`
   - Repository: `img-mcp-server`
   - Workflow filename: `publish.yml`
   - Environment: leave empty
   - Permission: allow `npm publish`
4. Save the trusted publisher.

The workflow is [`.github/workflows/publish.yml`](.github/workflows/publish.yml).
It requests `id-token: write`, so npm exchanges the GitHub OIDC token for a
short-lived publish credential automatically.

## Publishing a new version

```bash
# 1. Bump the version and create a commit + tag
npm version patch   # or minor / major

# 2. Push the commit and tag
git push --follow-tags

# 3. Create a published GitHub Release for the tag (vX.Y.Z)
gh release create "v$(node -p "require('./package.json').version')" --generate-notes
```

Creating the GitHub Release triggers **Publish to npm**. The workflow:

- verifies that the release tag matches `package.json`
- runs `npm ci`, builds, and runs the unit tests
- publishes with `npm publish --provenance --access public`
- attaches a signed npm provenance statement to the release

## Manual workflow trigger

For a pre-release or retry, run **Actions → Publish to npm → Run workflow**.
The optional `dist_tag` input defaults to `latest`; use `next` for pre-releases.

Do not publish the same version twice: npm rejects duplicate versions, and the
workflow intentionally has no skip-if-exists logic.

## Local verification

```bash
npm test
npm run test:local   # requires a local Chrome/Chromium
npm pack --dry-run
```
