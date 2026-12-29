#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
ANDROID_DIR="${REPO_ROOT}/android"

if [[ -z "${JAVA_HOME:-}" && -d "/opt/homebrew/opt/openjdk@17" ]]; then
  export JAVA_HOME="/opt/homebrew/opt/openjdk@17"
fi
if [[ -n "${JAVA_HOME:-}" ]]; then
  export PATH="${JAVA_HOME}/bin:${PATH}"
fi

export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
export ANDROID_SDK_ROOT="${ANDROID_HOME}"

if [[ ! -d "${ANDROID_HOME}" ]]; then
  echo "ERROR: ANDROID_HOME not found at ${ANDROID_HOME}" >&2
  exit 1
fi

KEYSTORE_DIR="${HOME}/.musedesk/android"
KEYSTORE_FILE="${KEYSTORE_DIR}/musedesk-release.jks"
KEYSTORE_PROPS="${KEYSTORE_DIR}/keystore.properties"

mkdir -p "${KEYSTORE_DIR}"
chmod 700 "${KEYSTORE_DIR}"

if [[ ! -f "${KEYSTORE_FILE}" || ! -f "${KEYSTORE_PROPS}" ]]; then
  echo "Generating persistent MuseDesk Android release keystore at ${KEYSTORE_FILE}..."
  STORE_PASS="$(openssl rand -hex 24)"
  KEY_PASS="${STORE_PASS}"
  KEY_ALIAS="musedesk-release"

  rm -f "${KEYSTORE_FILE}"
  keytool -genkeypair -v \
    -keystore "${KEYSTORE_FILE}" \
    -storetype PKCS12 \
    -alias "${KEY_ALIAS}" \
    -keyalg RSA \
    -keysize 4096 \
    -validity 10000 \
    -storepass "${STORE_PASS}" \
    -keypass "${KEY_PASS}" \
    -dname "CN=MuseDesk, OU=Engineering, O=MuseDesk, L=San Francisco, ST=CA, C=US" \
    >/dev/null 2>&1

  chmod 600 "${KEYSTORE_FILE}"

  cat > "${KEYSTORE_PROPS}" <<EOF
storeFile=${KEYSTORE_FILE}
storePassword=${STORE_PASS}
keyAlias=${KEY_ALIAS}
keyPassword=${KEY_PASS}
EOF
  chmod 600 "${KEYSTORE_PROPS}"
fi

export MUSEDESK_KEYSTORE_PROPERTIES="${KEYSTORE_PROPS}"

cd "${ANDROID_DIR}"
if [[ -x "./gradlew" ]]; then
  GRADLE_CMD="./gradlew"
else
  GRADLE_CMD="gradle"
fi

echo "Running unit tests and assembling signed release APK..."
"${GRADLE_CMD}" --no-daemon testReleaseUnitTest assembleRelease

BUILT_APK="${ANDROID_DIR}/app/build/outputs/apk/release/app-release.apk"
if [[ ! -f "${BUILT_APK}" ]]; then
  echo "ERROR: Built APK not found at ${BUILT_APK}" >&2
  exit 1
fi

APKSIGNER=""
for ver in 36.0.0 35.0.0 34.0.0; do
  if [[ -x "${ANDROID_HOME}/build-tools/${ver}/apksigner" ]]; then
    APKSIGNER="${ANDROID_HOME}/build-tools/${ver}/apksigner"
    break
  fi
done
if [[ -z "${APKSIGNER}" ]]; then
  APKSIGNER="$(find "${ANDROID_HOME}/build-tools" -maxdepth 2 -name apksigner -type f | sort -V | tail -n 1 || true)"
fi
if [[ -z "${APKSIGNER}" || ! -x "${APKSIGNER}" ]]; then
  echo "ERROR: apksigner not found under ${ANDROID_HOME}/build-tools" >&2
  exit 1
fi

echo "Verifying APK signature with ${APKSIGNER}..."
"${APKSIGNER}" verify --verbose "${BUILT_APK}"

VERSION_NAME="$(grep -E 'versionName\s*=' "${ANDROID_DIR}/app/build.gradle.kts" | head -n 1 | sed -E 's/.*"([^"]+)".*/\1/')"
OUT_DIR="${MUSEDESK_APK_OUT_DIR:-${REPO_ROOT}/android/dist}"
APK_FILENAME="${MUSEDESK_APK_FILENAME:-MuseDesk-v${VERSION_NAME}-native-android.apk}"
OUT_APK="${OUT_DIR}/${APK_FILENAME}"
mkdir -p "${OUT_DIR}"
cp -f "${BUILT_APK}" "${OUT_APK}"

APK_BYTES="$(wc -c < "${OUT_APK}" | tr -d ' ')"
APK_HUMAN="$(ls -lh "${OUT_APK}" | awk '{print $5}')"
APK_SHA256="$(shasum -a 256 "${OUT_APK}" | awk '{print $1}')"

echo ""
echo "=== MuseDesk Android Release APK Ready ==="
echo "Path:   ${OUT_APK}"
echo "Size:   ${APK_HUMAN} (${APK_BYTES} bytes)"
echo "SHA256: ${APK_SHA256}"
