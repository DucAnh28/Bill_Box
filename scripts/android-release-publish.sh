#!/usr/bin/env bash
set -euo pipefail

repo="repos/$GITHUB_REPOSITORY"
tag="v$VERSION"
apk="billbox-$tag.apk"
if [[ "$(gh api "$repo/git/ref/heads/main" --jq .object.sha)" != "$SHA" ]]; then
  echo 'main advanced during the build; the next green CI run will check the version.'
  exit 0
fi

gh api --paginate --slurp "$repo/releases?per_page=100" > "$RUNNER_TEMP/releases.json"
build=$(node scripts/android-release-plan.mjs "$RUNNER_TEMP/releases.json" "$VERSION" "$SHA")
if [[ "$build" == false ]]; then
  echo "$tag already published."
  exit 0
fi
tag_commit=$(git ls-remote origin "refs/tags/$tag" "refs/tags/$tag^{}" | tail -1 | cut -f1)
if [[ -n "$tag_commit" && "$tag_commit" != "$SHA" ]]; then
  echo "::error::Tag $tag points to different source."
  exit 1
fi
digest=$(sha256sum "$apk" | cut -d' ' -f1)
printf 'VersionCode: %s\n\nSHA-256: %s\n' "$CODE" "$digest" > "$RUNNER_TEMP/release-notes.md"
if ! jq -e --arg tag "$tag" 'flatten | any(.tag_name == $tag)' "$RUNNER_TEMP/releases.json" >/dev/null; then
  gh release create "$tag" --draft --target "$SHA" --title "BillBox Android $tag" --notes-file "$RUNNER_TEMP/release-notes.md"
fi
draft=$(gh release view "$tag" --json databaseId,isDraft,targetCommitish)
jq -e --arg sha "$SHA" '.isDraft and .targetCommitish == $sha' <<< "$draft" >/dev/null
gh release upload "$tag" "$apk" --clobber
gh api "$repo/releases/$(jq -r .databaseId <<< "$draft")/assets" |
  jq -e --arg name "$apk" --arg digest "sha256:$digest" 'any(.name == $name and .state == "uploaded" and .digest == $digest)' >/dev/null
gh release edit "$tag" --notes-file "$RUNNER_TEMP/release-notes.md" --draft=false --latest
