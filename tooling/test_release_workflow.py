"""Static safety checks for the production Android release workflow."""

from pathlib import Path
import unittest


ROOT = Path(__file__).resolve().parent.parent
WORKFLOW = (ROOT / ".github" / "workflows" / "release.yml").read_text(encoding="utf-8")


class ReleaseWorkflowTest(unittest.TestCase):
    def test_release_uses_project_key_only_when_configured(self):
        self.assertIn("Sign with the project key when the secrets are set", WORKFLOW)
        self.assertIn('if [ -z "${KEYSTORE_BASE64:-}" ]; then', WORKFLOW)
        self.assertIn("the APK is debug-signed", WORKFLOW)
        self.assertNotIn("missing ANDROID_KEYSTORE_BASE64; refusing to publish", WORKFLOW)
        self.assertIn('"$apksigner" verify --verbose --print-certs', WORKFLOW)
        self.assertNotIn("! grep -q 'CN=Android Debug'", WORKFLOW)

    def test_release_generates_and_publishes_delta_assets(self):
        self.assertIn("tooling/release_assets.py", WORKFLOW)
        self.assertIn("--delta-from 3", WORKFLOW)
        self.assertIn("DSH_RELEASE_PREFIX: agent-error", WORKFLOW)
        self.assertIn("DSH_RELEASE_REPO: ${{ github.repository }}", WORKFLOW)
        self.assertIn("! -name 'update.json' ! -name 'SHA256SUMS'", WORKFLOW)
        self.assertIn('"${assets[@]}" "$OUT/SHA256SUMS" "$OUT/update.json"', WORKFLOW)

    def test_release_asset_tool_can_target_this_repository(self):
        source = (ROOT / "tooling" / "release_assets.py").read_text(encoding="utf-8")
        self.assertIn('os.environ.get("DSH_RELEASE_REPO", "ccch1mneyyy/dsh-go")', source)
        self.assertIn('os.environ.get("DSH_RELEASE_PREFIX", "dsh-go")', source)
        self.assertIn('CHANNEL_PREFIX[\'release\']', source)


if __name__ == "__main__":
    unittest.main()
