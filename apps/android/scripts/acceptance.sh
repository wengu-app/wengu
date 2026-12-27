#!/usr/bin/env bash
# Runs only against the disposable AVD created here. Never target a developer's attached device.
set -euo pipefail
export PATH="$ANDROID_HOME/emulator:$ANDROID_HOME/platform-tools:$ANDROID_HOME/cmdline-tools/latest/bin:$PATH"
export ANDROID_SERIAL=emulator-5554
export ANDROID_AVD_HOME="$RUNNER_TEMP/avd"
mkdir -p "$ANDROID_AVD_HOME" captures
image='system-images;android-34;google_apis;x86_64'
sdkmanager --install 'emulator' "$image" > "$RUNNER_TEMP/sdk.log"
echo no | avdmanager create avd -n wengu -k "$image" -d pixel_6
sed -i -E '/^(hw.lcd.width|hw.lcd.height|hw.lcd.density|hw.keyboard|hw.ramSize) *=/d' "$ANDROID_AVD_HOME/wengu.avd/config.ini"
cat >> "$ANDROID_AVD_HOME/wengu.avd/config.ini" <<'CONFIG'
hw.lcd.width=900
hw.lcd.height=1920
hw.lcd.density=360
hw.keyboard=yes
hw.ramSize=3072
CONFIG
emulator -avd wengu -port 5554 -no-window -no-boot-anim -no-audio -no-snapshot -gpu swiftshader_indirect \
  -camera-back none -camera-front none -cores 2 > "$RUNNER_TEMP/emulator.log" 2>&1 &
pid=$!
trap 'tail -40 "$RUNNER_TEMP/emulator.log"; kill "$pid" || true' EXIT
timeout 240 bash -c 'adb wait-for-device; until adb shell getprop sys.boot_completed | grep -q 1; do sleep 2; done'
# The disposable emulator needs only the test activity. Prevent the stock Pixel
# launcher from covering captures with a first-boot ANR under software rendering.
adb shell pm disable-user --user 0 com.google.android.apps.nexuslauncher
adb shell am force-stop com.google.android.apps.nexuslauncher
adb shell input keyevent 82
adb shell settings put secure show_ime_with_hard_keyboard 0
adb shell settings put system show_touches 1
adb shell settings put system screen_off_timeout 1800000
adb shell wm size
adb shell wm density
adb install -t app/build/outputs/apk/debug/app-debug.apk
adb install -t app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk

package=dev.wengu.android.debug
adb shell am instrument -w -r -e class dev.wengu.EngineTest \
  "$package.test/androidx.test.runner.AndroidJUnitRunner" | tee "$RUNNER_TEMP/engine.txt"
grep -Eq 'OK \([0-9]+ tests?\)' "$RUNNER_TEMP/engine.txt"
failures=0
for scene in rich artifact tools review deck create manage appearance first; do
  echo "::group::$scene"
  adb shell pm clear "$package"
  log="$RUNNER_TEMP/$scene.txt"
  adb shell am instrument -w -r -e record true -e scene "$scene" -e class "dev.wengu.Acceptance#$scene" \
    "$package.test/androidx.test.runner.AndroidJUnitRunner" > "$log" 2>&1 &
  test_pid=$!
  for i in {1..180}; do
    if adb shell run-as "$package" ls files/ready >/dev/null 2>&1; then break; fi
    if ! kill -0 "$test_pid" 2>/dev/null; then break; fi
    sleep .25
  done
  raw="$RUNNER_TEMP/$scene.webm"
  if adb shell run-as "$package" ls files/ready >/dev/null 2>&1; then
    adb emu screenrecord start --time-limit 90 "$raw"
    sleep .5
    adb shell run-as "$package" touch files/recording
    for i in {1..300}; do
      if adb shell run-as "$package" ls files/finished >/dev/null 2>&1; then break; fi
      if ! kill -0 "$test_pid" 2>/dev/null; then break; fi
      sleep .25
    done
    adb emu screenrecord stop || true
    adb shell run-as "$package" touch files/stopped || true
  fi
  wait "$test_pid" || true
  cat "$log"
  if ! grep -q 'OK (1 test)' "$log"; then
    failures=1
    adb exec-out screencap -p > "captures/$scene-failure.png"
    adb logcat -d -s AndroidRuntime:E | tail -60
  fi
  for file in $(adb shell run-as "$package" ls files | tr -d '\r'); do
    if [[ $file =~ ^[a-z]+\.png$ ]]; then
      adb exec-out run-as "$package" cat "files/$file" > "captures/$file"
    fi
  done
  if ! ffmpeg -nostdin -loglevel error -y -i "$raw" -an -vf fps=30 -pix_fmt yuv420p \
      -c:v libx264 -crf 17 -preset veryfast -movflags +faststart "captures/$scene.mp4"; then
    failures=1
  fi
  echo "::endgroup::"
done
exit "$failures"
