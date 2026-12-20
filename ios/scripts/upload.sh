#!/bin/zsh
# 더비서 라이트 앱을 아카이브해서 App Store Connect(TestFlight)에 올린다.
# 사용: ios/scripts/upload.sh
# 전제: project.yml 의 DEVELOPMENT_TEAM 을 채웠고, Xcode → Settings → Accounts 에 그 팀 계정이 로그인돼 있고,
#       App Store Connect 에 같은 번들 ID 로 앱이 만들어져 있다. 빌드 번호(CURRENT_PROJECT_VERSION)는 매번 올린다.
# App Store Connect API 키로 올리려면(Xcode 로그인 없이): ios/asc-api-key.p8 (레포 제외) 를 두고
#       ASC_KEY_ID · ASC_ISSUER_ID 환경변수를 넣는다. 키 · ID 는 이 파일에 적지 않는다.
set -euo pipefail
cd "$(dirname "$0")/.."
KEY=$PWD/asc-api-key.p8
AUTH=()
if [[ -f $KEY ]]; then
  : ${ASC_KEY_ID:?asc-api-key.p8 를 쓰려면 ASC_KEY_ID 를 넣어 주세요}
  : ${ASC_ISSUER_ID:?asc-api-key.p8 를 쓰려면 ASC_ISSUER_ID 를 넣어 주세요}
  AUTH=(-authenticationKeyPath $KEY -authenticationKeyID $ASC_KEY_ID -authenticationKeyIssuerID $ASC_ISSUER_ID)
fi
TEAM=$(awk '/DEVELOPMENT_TEAM:/ {gsub(/"/, "", $2); print $2; exit}' project.yml)
[[ -z $TEAM ]] && { echo "project.yml 의 DEVELOPMENT_TEAM(Apple 팀 ID)을 먼저 채워 주세요"; exit 1; }
OUT=build/upload
mkdir -p $OUT
cat > $OUT/ExportOptions.plist <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>upload</string>
  <key>teamID</key><string>$TEAM</string>
  <key>signingStyle</key><string>automatic</string>
  <key>manageAppVersionAndBuildNumber</key><false/>
</dict></plist>
PLIST
command -v xcodegen >/dev/null && xcodegen generate -q
echo "== Lite 아카이브"
xcodebuild -project TheBesirLite.xcodeproj -scheme Lite -configuration Release \
  -destination 'generic/platform=iOS' -archivePath $OUT/Lite.xcarchive -allowProvisioningUpdates $AUTH archive -quiet
echo "== Lite 업로드"
xcodebuild -exportArchive -archivePath $OUT/Lite.xcarchive -exportOptionsPlist $OUT/ExportOptions.plist \
  -exportPath $OUT/Lite -allowProvisioningUpdates $AUTH
echo "완료. App Store Connect → TestFlight 에서 처리(10~30분)를 기다린다."
