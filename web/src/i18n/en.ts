/** English strings — the source of truth for the key set.
 *  he.ts is typed against these keys, so a missing translation fails the
 *  typecheck rather than showing up as a raw key in the UI.
 *
 *  Placeholders use {name} and are filled by t(key, { name: ... }). */

export const en = {
  // ---- Common ----
  "common.save": "Save",
  "common.cancel": "Cancel",
  "common.delete": "Delete",
  "common.edit": "Edit",
  "common.add": "Add",
  "common.close": "Close",
  "common.yes": "Yes",
  "common.no": "No",
  "common.never": "Never",
  "common.none": "None",
  "common.loading": "Loading…",
  "common.dismiss": "Dismiss",
  "common.signOut": "Sign out",
  "common.saved": "Saved.",
  "common.saving": "Saving…",

  // ---- Relative time ----
  "time.justNow": "just now",
  "time.minuteAgo": "a minute ago",
  "time.minutesAgo": "{count} minutes ago",
  "time.hourAgo": "an hour ago",
  "time.hoursAgo": "{count} hours ago",
  "time.today": "Today",

  // ---- App shell ----
  "app.title": "Alarm",
  "app.deviceOnline": "Device online",
  "app.deviceOffline": "Device offline or no heartbeat yet",
  "app.account": "Account",
  "app.projectId": "Active project id — RTDB paths are namespaced under this",
  "app.switchProject": "Switch project",
  "app.language": "Language",
  "app.offline": "Offline — showing last known state",
  "app.updateAvailable": "A new version is available.",
  "app.reload": "Reload",

  // ---- Navigation ----
  "nav.operations": "Operations",
  "nav.configure": "Configure",
  "nav.explore": "Events",
  "nav.members": "Members",
  "nav.simulator": "Simulator",

  // ---- Auth / gate ----
  "auth.signInWithGoogle": "Sign in with Google",
  "auth.checkingAccess": "Checking access…",
  "auth.accessDenied": "Access denied",
  "auth.accessDeniedBody":
    "This account isn’t authorised for the alarm system. Ask an administrator to invite {email}.",
  "auth.noProjects": "No projects yet",
  "auth.noProjectsBody":
    "You don’t have access to any project yet. Ask an administrator to invite you.",

  // ---- Operations ----
  "ops.title": "Operations",
  "ops.loadingDeviceState": "Loading device state…",
  "ops.noProject": "No project selected.",
  "ops.device": "Device",
  "ops.server": "Server",
  "ops.armed": "Armed",
  "ops.disarmed": "Disarmed",
  "ops.disarm": "Disarmed",
  "ops.alarm": "Alarm",
  "ops.alarmCauseUnknown": "cause unknown",
  "ops.alarmAt": "at {time}",
  // Shown when the device rebooted itself rather than being restarted by a
  // person — otherwise a crash-and-recover is completely invisible.
  "ops.deviceRestarted": "Device restarted",
  "ops.bootAt": "at {time}",
  "ops.bootPowerOn": "Powered on normally",
  "ops.bootExternal": "Reset externally",
  "ops.bootSwRestart": "Restarted by the firmware",
  "ops.bootPanic": "Recovered from a crash",
  "ops.bootWatchdog": "Recovered from a freeze",
  "ops.bootBrownout": "Recovered from a power dip",
  "ops.bootDeepSleep": "Woke from deep sleep",
  "ops.bootUnknown": "Restarted for an unknown reason",
  "ops.sos": "SOS",
  "ops.sosConfirm": "Press again to sound",
  "ops.sosCancel": "Cancel",
  "ops.sosTitle": "Sound the siren now",
  "ops.sosDisabled": "Siren is disabled in settings",
  "ops.captureNow": "Capture",
  "ops.captureNowTitle": "Grab snapshots from all cameras now",
  "ops.captureSent": "Capture request sent",
  "ops.siren": "Siren",
  "ops.sirenDisabled": "Disabled — alarms will not sound the siren",
  "ops.sirenSounding": "Sounding",
  "ops.sirenEnabledQuiet": "Enabled — not sounding",
  "ops.forceSilence": "Force Silence",
  "ops.offlineCannotArm": "Offline — arming is unavailable",

  // ---- Firmware (over-the-air update) ----
  "fw.title": "Firmware",
  "fw.running": "Running {version}",
  "fw.runningUnknown": "Running version not reported yet",
  "fw.unsupported":
    "This device's firmware predates remote updates. Flash it over USB once; every update after that can be installed from here.",
  "fw.upToDate": "Up to date",
  "fw.nonePublished": "No firmware has been published yet",
  "fw.available": "Update available: {version}",
  "fw.publishedAt": "Published {time}",
  "fw.install": "Install",
  "fw.installConfirm": "Press again to install",
  "fw.installTitle":
    "The device downloads the update while it keeps protecting, then restarts (a few seconds). If the new firmware cannot reach the cloud within 10 minutes it reverts to this version by itself.",
  "fw.offline": "Device offline — cannot install",
  "fw.sirenBusy": "Not while the siren is sounding",
  "fw.requested": "Request sent — waiting for the device…",
  "fw.status.downloading": "Downloading {version} — {progress}%",
  "fw.status.rebooting": "Restarting into {version}…",
  "fw.status.ok": "Updated to {version}",
  "fw.status.failed": "Update to {version} failed",
  "fw.status.refused": "Device declined update to {version}",
  "fw.status.rolledBack": "{version} failed its health check — reverted to the previous firmware",
  "fw.refused.siren": "the alarm was active",
  "fw.refused.expired": "the request expired before the device saw it",
  "fw.refused.sameVersion": "already running it",
  "fw.refused.busy": "another update was in progress",
  "fw.refused.badRequest": "the request was malformed",

  // ---- Configure ----
  "cfg.title": "Configure",
  "cfg.tab.general": "General",
  "cfg.tab.sensors": "Sensors",
  "cfg.tab.profiles": "Profiles",
  "cfg.tab.siren": "Siren",
  "cfg.tab.remotes": "Remotes",
  "cfg.tab.camera": "Camera",
  "cfg.tab.notifications": "Notifications",

  // Remotes tab
  "cfg.remotes.intro":
    "Remote controls arm, disarm and trigger SOS. They work even when the device is offline.",
  "cfg.remotes.none": "No remotes paired yet.",
  "cfg.remotes.paired": "Paired remotes",
  "cfg.remotes.unrecognised": "Unrecognised remotes",
  "cfg.remotes.pressHint":
    "Press any button on a remote — it appears here within a few seconds. Any one button pairs the whole remote.",
  "cfg.remotes.noCandidates": "Nothing heard yet. Press a button on the remote.",
  "cfg.remotes.buttonsSeen": "Buttons",
  "cfg.remotes.lastSeen": "Last seen",
  "cfg.remotes.events": "Events",
  "cfg.remotes.pairTitle": "Pair remote: {identity}",
  "cfg.remotes.namePlaceholder": "e.g. Ariel’s keyfob",
  "cfg.remotes.pair": "Pair remote",
  "cfg.remotes.name": "Name",
  "cfg.remotes.identity": "Identity",
  "cfg.remotes.unpair": "Unpair",
  "cfg.remotes.legend": "What the buttons do",
  "cfg.remotes.armedBlocked":
    "Disarm the system before pairing a remote.",

  // Sensors tab
  "cfg.sensors.loading": "Loading sensors…",
  "cfg.sensors.paired": "Paired Sensors",
  "cfg.sensors.nonePaired": "No paired sensors yet.",
  "cfg.sensors.name": "Name",
  "cfg.sensors.rfId": "RF ID",
  "cfg.sensors.battery": "Battery",
  "cfg.sensors.pairedAt": "Paired",
  "cfg.sensors.lastSeen": "Last Seen",
  "cfg.sensors.firstSeen": "First Seen",
  "cfg.sensors.events": "Events",
  "cfg.sensors.alertAfterDays": "Alert after (days)",
  "cfg.sensors.alertAfterDaysHelp":
    "Days without a trigger before sending an alert. -1 = never.",
  "cfg.sensors.neverAlert": "-1 = never alert",
  "cfg.sensors.unpair": "Unpair",
  "cfg.sensors.pair": "Pair",
  "cfg.sensors.pairTitle": "Pair Sensor: {rfId}",
  "cfg.sensors.alreadyPaired":
    "This sensor is already paired — the same device sends several codes, and they all share one entry.",
  "cfg.sensors.namePlaceholder": "e.g. Front door",
  "cfg.sensors.addToProfiles": "Add an immediate rule to every profile",
  "cfg.sensors.addToProfilesHelp":
    "Creates one rule per profile ({count}) so the sensor is active as soon as it is paired. Without this it triggers nothing until you add a rule yourself.",
  "cfg.sensors.addToProfilesNone":
    "No profiles yet — create one in the Profiles tab to give this sensor a rule.",
  "cfg.sensors.unrecognised": "Unrecognised Sensors",
  "cfg.sensors.unrecognisedHint":
    "Trigger a physical sensor and watch its “Last Seen” update to identify it.",
  "cfg.sensors.noneSeen": "None seen.",
  "cfg.sensors.noneSeenBody":
    "Unpaired sensors appear here as soon as they transmit — they are read live from this project’s events, so nothing needs to be set up first.",
  "cfg.sensors.wrongProjectHint":
    "If a sensor is transmitting, check that the project shown in the header ({projectId}) is the one your device reports to — each project reads a separate events path.",
  "cfg.sensors.olderSensors": "Older sensors ({count})",
  "cfg.sensors.unpairConfirm":
    "Unpair “{name}” ({rfId})?{impact}\n\nPast events stay in the timeline. The sensor will reappear as unrecognised if it keeps transmitting.",
  "cfg.sensors.unpairImpact":
    "\n\n{updates} rule(s) will be updated and {deletes} rule(s) deleted.",
  "cfg.sensors.batteryOk": "ok",
  "cfg.sensors.batteryLow": "low",
  "cfg.sensors.batteryToday": "changed today",
  "cfg.sensors.batteryDaysAgo": "changed {count}d ago",
  "cfg.sensors.batteryMonthsAgo": "changed {count}mo ago",
  "cfg.sensors.batteryNotRecorded": "change date not recorded",
  "cfg.sensors.batteryChangedLabel": "Battery last changed",
  "cfg.sensors.batteryStale": "battery overdue",
  "cfg.sensors.water": "water",
  "cfg.sensors.cameras": "Cameras",
  "cfg.sensors.camerasHelp":
    "Pick the cameras to photograph when this sensor trips. None selected means no photos for this sensor.",
  "cfg.sensors.noCameras": "No cameras",
  "cfg.sensors.definiteBreach": "Definite breach",
  "cfg.sensors.definiteBreachHelp":
    "An alarm from this sensor is a confirmed break-in: sends an emergency notification that repeats until acknowledged and sounds even when your phone is muted. Leave unticked for sensors that need camera confirmation, such as motion — those send an ordinary notification that respects mute, which the AI judge upgrades to an emergency if it sees a person. Note that with no camera judging configured, an unticked sensor will never upgrade.",

  // Profiles tab
  "cfg.profiles.loading": "Loading profiles…",
  "cfg.profiles.namePlaceholder": "Profile name (e.g. Away)",
  "cfg.profiles.addProfile": "Add profile",
  "cfg.profiles.enabled": "Enabled",
  "cfg.profiles.activeOnDevice": "Active on device",
  "cfg.profiles.activeOnServer": "Active on server",
  "cfg.profiles.rename": "Rename",
  "cfg.profiles.renameLabel": "Profile name",
  "cfg.profiles.rules": "Rules",
  "cfg.profiles.noRules": "No rules.",
  "cfg.profiles.addRule": "Add rule",
  "cfg.profiles.editRule": "Edit Rule",
  "cfg.profiles.deleteProfileConfirm":
    "Delete profile “{name}” and all its rules?",
  "cfg.profiles.createProfile": "Create Profile",
  "cfg.profiles.disabledSuffix": "(disabled)",
  "cfg.profiles.enabledHelp": "Enabled (available to arm in Operations)",
  "cfg.profiles.unnamedRule": "(unnamed)",
  "cfg.profiles.addRuleTo": "Add Rule to {profile}",
  "cfg.profiles.nameRequired": "Name (required)",
  "cfg.profiles.nameOptional": "Name",
  "cfg.profiles.requiredForMulti": "Required for multi-sensor rules",
  "cfg.profiles.optionalLabel": "Optional label",
  "cfg.profiles.selectSensors": "Select Sensors:",

  // Rule editor
  "cfg.rule.name": "Rule name",
  "cfg.rule.namePlaceholder": "e.g. Night watch",
  "cfg.rule.condition": "Condition",
  "cfg.rule.type.immediate": "Immediate",
  "cfg.rule.type.count_in_window": "Count in window",
  "cfg.rule.type.entry_delay": "Entry delay",
  "cfg.rule.type.multi_sensor": "Multiple sensors",
  "cfg.rule.count": "Trigger count",
  "cfg.rule.windowSec": "Window (seconds)",
  "cfg.rule.delaySec": "Delay (seconds)",
  // Minimum separation between triggers. Optional: blank/0 = no minimum,
  // which is how every rule behaved before the field existed.
  "cfg.rule.breachSatisfies": "A camera sighting is enough on its own",
  "cfg.rule.breachSatisfiesHelp":
    "When the AI sees a person in the snapshots, raise the alarm immediately — without waiting for the trigger count or the other sensors. The counting still works on its own when the cameras or the internet are unavailable, so this only ever adds a faster path.",
  "cfg.rule.breachSatisfiesNote":
    "Needs cameras selected for the sensor and camera mode set to Capture + AI judge.",
  "cfg.rule.minGapSec": "Minimum gap (seconds)",
  "cfg.rule.minGapHelp":
    "Ignores repeat triggers that arrive sooner than this, so a motion sensor re-triggering on the same movement does not count twice. Leave blank for no minimum. Use a wider window when you set this — with a 30s window and a 20s gap almost nothing can match.",
  "cfg.rule.triggersPerSensor": "Triggers required per sensor",
  "cfg.rule.conditionType": "Condition Type",
  "cfg.rule.multiHint": "Two or more sensors — the rule is a Multi Sensor condition.",
  "cfg.rule.allMustReach": "All sensors must reach their count within the window.",
  // Quorum ("2 of 3"). Offered only for 3+ sensors: with two, the only valid
  // value is the AND the rule already has.
  "cfg.rule.sensorsRequired": "Sensors required",
  "cfg.rule.ofSensors": "of {count}",
  "cfg.rule.quorumMustReach":
    "Any {quorum} of the {count} sensors must reach their count within the window.",
  "cfg.rule.invalid": "Invalid condition parameters.",
  "cfg.rule.noSensors": "Select at least one sensor.",

  // Siren tab
  "cfg.siren.enabled": "Siren enabled",
  "cfg.siren.enabledHelp":
    "When off, alarms are recorded and notified but the siren never sounds.",
  "cfg.siren.currentAddress": "Current paired address:",
  "cfg.siren.notGenerated": "Not generated yet",
  "cfg.siren.sendPairing": "Send pairing signal",
  "cfg.siren.pairingSent": "Pairing signal sent.",
  "cfg.siren.beepTwice": "Did the siren beep twice?",
  "cfg.siren.pairFailed": "Pairing did not succeed. Likely causes:",
  "cfg.siren.pairFailOutOfRange":
    "The siren may be out of range of the alarm device.",
  "cfg.siren.pairFailNotLearning":
    "The siren may not have been in learn mode — press its SET button three times, then retry.",
  "cfg.siren.disabledWarn": "Siren is disabled — the device will evaluate alarm rules but never sound the siren or fire the relay.",
  "cfg.siren.pressSet": "Press SET on the siren until its lights come on, then click Send pairing signal.",
  "cfg.siren.deafWhileTx": "The alarm cannot detect sensors while it is transmitting (about 10 seconds).",
  "cfg.siren.sending": "Sending pairing command to device…",
  "cfg.siren.transmitting": "Waiting for device (up to 30 s), then transmitting for 10 s — the siren should beep twice.",
  "cfg.siren.noTryAgain": "No, try again",
  "cfg.siren.pairedOk": "Siren paired successfully. Address:",
  "cfg.siren.pairAgain": "Pair again",
  "cfg.siren.retry": "Retry",
  "cfg.siren.learnTimedOut": "Learn mode may have timed out — press SET again immediately before retrying.",
  "cfg.siren.pairInstructions":
    "Press the SET button on the siren three times, then send the pairing signal within 10 seconds. Two beeps mean success.",

  // Camera tab
  "cfg.camera.mode": "Camera mode",
  "cfg.camera.modeOff": "Off",
  "cfg.camera.modeCapture": "Capture snapshot",
  "cfg.camera.modeCaptureJudge": "Capture + AI judge",
  "cfg.camera.modeHelp":
    "Capture takes a snapshot on every armed trigger. Capture + AI judge additionally asks an AI model to judge the snapshot before alerting.",
  "cfg.camera.host": "NVR host",
  "cfg.camera.hostPlaceholder": "192.168.1.50",
  "cfg.camera.hostHelp":
    "Local IP of your NVR. Find it in your router's device list or the NVR's network settings screen.",
  "cfg.camera.port": "NVR port",
  "cfg.camera.portHelp":
    "DVRIP/Sofia management port — 34567 on most Xiongmai/iCSee NVRs. Leave unchanged unless your NVR shows a different value in its network settings.",
  "cfg.camera.user": "NVR user",
  "cfg.camera.password": "NVR password",
  "cfg.camera.passwordUnchanged": "Unchanged — leave blank to keep it",
  "cfg.camera.cooldown": "Capture cooldown (seconds)",
  "cfg.camera.cooldownHelp":
    "Minimum time between snapshots, to avoid flooding the NVR on repeated triggers.",
  "cfg.camera.captureWhenDisarmed": "Capture while disarmed",
  "cfg.camera.captureWhenDisarmedHelp":
    "Off: snapshots are taken only while the system is armed, or when a trigger raises an alarm while disarmed (an always-on rule). Manual Capture always works.",
  "cfg.camera.cameraTrigger": "Camera person detection",
  "cfg.camera.cameraTriggerOff": "Off",
  "cfg.camera.cameraTriggerObserve": "Observe only",
  "cfg.camera.cameraTriggerHelp":
    "Observe only: while armed, whenever the recorder's own person detection fires, that camera's frame is sent to the AI judge and the verdict is shown in Events. Nobody is alerted and the siren is never touched. Needs Capture + AI judge mode and a firmware with this feature.",
  "cfg.camera.retention": "Snapshot retention (days)",
  "cfg.camera.retentionHelp": "Snapshots older than this are deleted automatically.",
  "cfg.camera.names": "Camera names",
  "cfg.camera.namesHelp":
    "Names appear wherever a camera is shown — photo galleries, sensor settings and alert messages. Leave blank to show “Camera N”.",
  "cfg.camera.channelN": "Channel {channel}",
  "cfg.camera.namePlaceholder": "Camera {channel}",
  "cfg.camera.judgeProvider": "AI judge provider",
  "cfg.camera.judgeProviderOff": "Off",
  "cfg.camera.judgeProviderClaude": "Claude",
  "cfg.camera.judgeProviderGemini": "Gemini",
  "cfg.camera.judgeProviderDecision": "Gemini Decisions",
  "cfg.camera.judgeRequiredWarn":
    "Capture + AI judge requires a judge provider — otherwise every armed trigger fails safe to a breach alert.",
  "cfg.camera.judgeKeyHint":
    "The API key is stored on the server and is not editable here — it is deliberately kept out of the browser.",
  "cfg.camera.judgeModel": "Judge model",
  "cfg.camera.judgeModelPlaceholder": "claude-sonnet-5",
  "cfg.camera.judgeModelPlaceholderGemini": "gemini-3.5-flash-lite",
  "cfg.camera.judgeModelPlaceholderDecision": "gemini-decision-1",
  "cfg.camera.judgePrompt": "Judge prompt",
  "cfg.camera.judgePromptPlaceholder":
    "Describe what should count as a breach in this snapshot…",
  "cfg.camera.saved": "Saved.",

  // ---- Explore ----
  "explore.title": "Events",
  "explore.loading": "Loading events…",
  "explore.noEvents": "No events today or yesterday.",
  "explore.noEventsInRange": "No events in this date range.",
  "explore.filterFrom": "From",
  "explore.filterTo": "To",
  "explore.filterClear": "Clear dates",
  "explore.timestamp": "Timestamp",
  "explore.sensor": "Sensor",
  "explore.event": "Event",
  "explore.batteryLow": "Battery Low",
  "explore.rssi": "RSSI",
  "explore.system": "System",
  "explore.loadMore": "Load 100 older",
  "explore.loadAll": "Load all",
  "explore.loadingMore": "Loading older events…",
  "explore.allLoaded": "All events loaded.",
  "explore.loadedCount": "{count} events",
  "explore.eventType.trigger": "Trigger",
  "explore.eventType.tamper": "Tamper",
  "explore.eventType.battery_low": "Battery low",
  "explore.eventType.water": "Water",
  "explore.eventType.close": "Close",
  "explore.eventType.alarm": "Alarm",
  "explore.eventType.armed": "Armed",
  "explore.eventType.disarmed": "Disarmed",
  // Names WHICH remote armed/disarmed. {name} is the remote's user-given
  // name; the word around it is translated so the database can stay
  // language-neutral.
  "explore.remoteSubject": "Remote {name}",
  // Shown when the identity matched no paired remote (e.g. one removed in the
  // UI but still transmitting).
  "explore.eventSource.remote": "Remote",
  // Names WHAT armed/disarmed when the change came from the cloud rather than
  // the hardware. {name} here is the PROFILE, not a remote — these rows used
  // to render as "Remote <profile>", claiming a remote was used.
  "explore.armSubject": "{source} — {name}",
  "explore.eventSource.app": "App",
  "explore.eventSource.schedule": "Schedule",
  "explore.eventSource.telegram": "Telegram",
  // Controller lifecycle, not sensor activity.
  "explore.eventType.device_restart": "Restarted",
  "explore.eventType.device_offline": "Went offline",
  "explore.eventType.device_online": "Back online",
  "explore.eventType.manual_capture": "Manual capture",
  "explore.eventType.camera_person": "Camera saw a person",
  // Camera snapshots + AI verdict, joined from the separate `timeline`
  // collection (see snapshotThumb.ts) rather than carried on the event row
  // itself.
  "explore.camera": "Camera",
  "explore.snapshotAlt": "Camera {channel}",
  "explore.browseSnapshots": "{count} photo(s)",
  "explore.verdict.breach": "Confirmed breach (AI)",
  "explore.verdict.safe": "False positive (AI)",
  "explore.verdict.observePerson": "Person (AI, observe only)",
  "explore.verdict.observeNone": "No person (AI, observe only)",
  "explore.expandedSnapshotAlt": "Expanded camera snapshot",
  "explore.renameCameras": "Rename cameras",
  "explore.cameraNamePlaceholder": "Camera {channel}",
  "explore.saveNames": "Save names",
  "explore.namesSaved": "Camera names saved.",

  // ---- Members ----
  "members.title": "Members",
  "members.loading": "Loading members…",
  "members.email": "Email",
  "members.role": "Role",
  "members.role.admin": "Admin",
  "members.role.user": "User",
  "members.invite": "Invite",
  "members.invitePlaceholder": "email@example.com",
  "members.inviteSent": "Invited {email}.",
  "members.remove": "Remove",
  "members.removeConfirm": "Remove {email} from this project?",
  "members.currentMembers": "Current Members",
  "members.addMember": "Add a Member",
  "members.emailPlaceholder": "Email address",
  "members.adding": "Adding…",
  "members.addButton": "Add Member",
  "members.granted": "{email} now has {role} access.",
  "members.grantFailed": "Failed to grant access.",
  "auth.signInSubtitle": "Sign in to manage your alarm system.",
  "members.adminRequired": "Admin access required.",

  // ---- Settings ----
  "settings.projectName": "Project Name",
  "settings.telegramBotToken": "Telegram Bot Token",
  "settings.telegramChatId": "Telegram Chat ID",
  "settings.notifyEveryTrigger":
    "Notify on every sensor trigger (battery-low and tamper always notify)",
  "settings.notifyChannels": "Notification channels",
  "settings.channelTelegram": "Telegram",
  "settings.channelPushover": "Pushover",
  "settings.notifyChannelsNone":
    "No channels selected — no notifications will be sent.",
  "settings.pushoverNotConfigured":
    "No Pushover credentials set — fill in the app token and user key below.",
  "settings.savePushoverCreds": "Save credentials",
  "settings.pushoverCredentialsHelp":
    "Stored separately from the rest of the project and readable only by admins. Create an application at pushover.net/apps/build for the app token; the user key is on your Pushover dashboard.",
  "settings.pushoverAppToken": "App token",
  "settings.pushoverAppTokenHelp":
    "The API token of a Pushover application you create at pushover.net/apps/build. Roughly 30 characters. One application can alert any number of your devices.",
  "settings.pushoverUserKey": "User key",
  "settings.pushoverUserKeyHelp":
    "Your own user key, shown on the Pushover dashboard after signing in. Roughly 30 characters. This is who gets woken up — a group key works here too.",
  "settings.pushoverDevices": "Devices",
  "settings.pushoverDevicesHelp":
    "Which of this user key's devices get the alerts, by their names in the Pushover app (Settings → device name), separated by commas. Leave blank to alert every device on the account.",
  "settings.pushoverDevicesPlaceholder": "All devices",
  "settings.pushoverCredsIncomplete":
    "Both the app token and the user key are needed — with only one, Pushover sends nothing.",
  "settings.pushoverCredsLoadFailed":
    "Could not read the Pushover credentials. Admin access is required to view or change them.",
  "settings.pushoverCriticalAlertsHint":
    "Only alarms from Definite breach sensors break through a muted ringer, and only after you enable Critical Alerts inside the Pushover app. Alerts from sensors that need confirmation arrive as normal notifications and stay silent while your phone is muted, until the AI judge confirms a breach.",
  "settings.notifications": "Notifications",
  "settings.pushoverSound": "Pushover sound",
  "settings.pushoverSoundHelp":
    "Only the long sounds keep playing. An emergency alert re-sends the notification every repeat interval rather than holding one continuous tone, so a short sound gives you a series of brief blips instead of an alarm. Pick a long sound (Persistent is the most insistent) if an alert has to wake you.",
  "settings.pushoverSoundDefault": "Pushover default (your app setting)",
  "settings.pushoverSoundLong": "Long — keeps playing",
  "settings.pushoverSoundShort": "Short — one shot",
  "settings.pushoverRetry": "Repeat every (seconds)",
  "settings.pushoverRetryHelp":
    "How often an emergency alert re-alerts until you acknowledge it in the Pushover app. Minimum 30 seconds. Applies to definite-breach alarms only.",
  "settings.pushoverExpire": "Give up after (seconds)",
  "settings.pushoverExpireHelp":
    "How long an unacknowledged emergency alert keeps repeating before it stops. Maximum 10800 (3 hours). Pushover also stops after 50 attempts.",
  "settings.sirenAndAlarm": "Siren & Server Alarm",
  "settings.sirenDuration": "Siren Duration (seconds)",
  "settings.batteryAlertMonths": "Battery age alert (months)",
  "settings.batteryAlertMonthsHelp":
    "Notify once when a sensor battery is older than this. 0 disables it. Sensors with no recorded change date are aged from when they were paired.",
  "settings.judgeWaitSec": "Wait for camera check (seconds)",
  "settings.judgeWaitSecHelp":
    "For sensors marked “needs camera confirmation”, hold the alarm notification until the AI has looked at the snapshots, so a false alarm never wakes you. 0 sends immediately. Only applies when the sensor has cameras selected and the camera mode is Capture + AI judge; if no verdict arrives the alarm is sent anyway after 45 seconds. The siren is not affected.",
  "settings.whatToNotify": "What to notify",
  "settings.serverSendsNotification": "Send notification on alarm",
  "settings.serverSendsNotificationHelp":
    "When the server is not triggering the siren, send the alarm notification anyway. With “Server triggers siren” on, the alarm notification is always sent and this has no effect.",
  "settings.serverTriggersSiren": "Server triggers siren on alarm",
  "settings.telegram": "Telegram",
  "settings.botTokenHelp":
    "In Telegram, message @BotFather, send /newbot, follow the prompts, and copy the token it gives you (looks like 123456789:ABCdef...). Leave blank to disable Telegram alerts.",
  "settings.chatIdHelp":
    "The chat that receives alerts. For a direct message to you: open @userinfobot and it replies with your numeric ID (a positive number) — use that. For a group: add your bot to the group, send a message there, then open the getUpdates API URL and read chat.id (group IDs are negative, e.g. -1001234567890).",
  "settings.help": "Help",
  "settings.saveSettings": "Save Settings",
  "settings.unsavedWarning": "You have unsaved changes. Leave without saving?",
  "settings.unsavedBadge": "Unsaved changes",
  "settings.noChanges": "No changes to save",
  "settings.saveFailed": "Failed to save settings.",

  // ---- Create project ----
  "create.title": "Create Project",
  "create.projectName": "Project name",
  "create.create": "Create",
  "create.creating": "Creating…",
  "create.projectCreated": "Project Created",
  "create.saveKeyNow": "Save this API key now.",
  "create.notShownAgain": "It will not be shown again.",
  "create.copy": "Copy",
  "create.copied": "Copied ✓",
  "create.useKeyIn": "Use this key in your edge device firmware configuration.",
  "create.savedContinue": "I’ve saved it — continue",
  "create.botTokenOptional": "Telegram Bot Token (optional)",
  "create.chatIdOptional": "Telegram Chat ID (optional)",
  "create.failed": "Failed to create project.",
  "create.apiKeyTitle": "Device API key",
  "create.apiKeyWarning":
    "Copy this now — it is shown once and cannot be recovered.",

  // ---- Simulator ----
  "sim.title": "Simulator",
  "sim.rfId": "RF ID",
  "sim.fire": "Fire event",
  "sim.fired": "Event sent.",
  "cfg.rule.always": "Always active — fires even when disarmed",
  "cfg.rule.alwaysHelp":
    "For smoke or gas detectors. Ignores arm state, but still respects the siren setting. Applies to one sensor with an immediate trigger.",
  "cfg.rule.alwaysMultiHint":
    "Always active applies to a single sensor. Remove the extra sensors to enable it.",
  "cfg.rule.alwaysCleared":
    "Always active was turned off: it applies to a single sensor, and this rule now covers several.",
  "cfg.rule.alwaysBadge": "always",
  "ops.alwaysRules": "{count} always-on rule(s) fire even while disarmed",
  "settings.timezone": "Time zone",
  "settings.timezoneHelp":
    "Schedules resolve their times in this zone. Daylight saving is handled automatically.",

  // ---- Schedules ----
  "sched.title": "Schedules",
  "sched.none": "No schedules yet.",
  "sched.add": "Add schedule",
  "sched.edit": "Edit schedule",
  "sched.name": "Name",
  "sched.side": "Side",
  "sched.side.device": "device",
  "sched.side.server": "server",
  "sched.profile": "Profile",
  "sched.armTime": "Arm at",
  "sched.disarmTime": "Disarm at",
  "sched.armOptional": "Leave empty to arm manually",
  "sched.disarmOnly": "disarm only",
  "sched.repeat": "Repeat",
  "sched.repeat.weekly": "Weekly",
  "sched.repeat.once": "Once",
  "sched.date": "Date",
  "sched.everyDay": "every day",
  "sched.next": "Next: {what}",
  "sched.nextArm": "{side} arms {when}",
  "sched.nextDisarm": "{side} disarms {when}",
  "sched.nextNone": "nothing scheduled",
  "sched.overlapWarning":
    "This overlaps another schedule on the same side. Both will run; the later edge wins.",
  "sched.disabledProfile":
    "This profile is disabled — the arm step will be skipped.",
  "sched.enable": "Enable schedule",
  "sched.disable": "Disable schedule",
  "sched.day.0": "Sun",
  "sched.day.1": "Mon",
  "sched.day.2": "Tue",
  "sched.day.3": "Wed",
  "sched.day.4": "Thu",
  "sched.day.5": "Fri",
  "sched.day.6": "Sat",
} as const;

export type TranslationKey = keyof typeof en;
