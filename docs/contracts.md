# External Interface Contracts

This document defines interfaces crossing the Worldview process boundary.

## Inputs

### Graupel → Worldview WebSocket

- **Direction:** Input
- **External party:** Graupel (upstream CZML and UCI stream producer)
- **Transport:** WebSocket over TCP
- **Default endpoint:** `ws://<host>:21400`
- **Payload:** JSON CZML packet object, array of CZML packet objects, or a
  root-wrapped UCI message object in OMS LA CAL JSON format

#### Payload classification

- JSON arrays are treated as CZML packet arrays.
- JSON objects with an `id` field are treated as CZML packets.
- JSON objects with exactly one recognized UCI root key are treated as UCI
  messages in OMS LA CAL JSON format.
- If a JSON object contains both `id` and a recognized UCI root key, `id` wins
  and the object is treated as CZML.
- If a CZML packet contains `properties.source === 'uci'`, `properties.message_type`,
  and an embedded message under `properties.uci[message_type]`, the embedded UCI
  payload is extracted and processed while standard entity rendering is skipped.
- Unsupported JSON shapes are ignored with a warning.

Recognized UCI root keys are `SystemStatus`, `SubsystemStatus`, `ServiceStatus`,
`OperatorNotification`, `SignalReport`, `ESM_Activity`, `PO_Activity`,
`ObservationMeasurementReport`, and `NavigationReport`.

#### UCI Component Identification

Worldview maps incoming `SystemID` fields to the platform UI status badge. This mapping relies on resolving a runtime configuration variable representing the string name of the platform against a namespace realm, producing an expected UUIDv5 for the platform.

1. The `WORLDVIEW_NAMESPACE_UUID` environment variable defines the realm (defaults to `507e1ce1-1111-4444-8888-507e1ce11111`).
2. The `WORLDVIEW_PLATFORM_SYSTEM_NAME` environment variable defines the known platform component name.
3. At startup, Worldview deterministically derives a UUIDv5 for this name using the namespace UUID.
4. Incoming UCI platform message IDs (such as `SystemStatus.MessageData.SystemID.UUID`) are checked against this derived UUIDv5 string to render the platform badge.

If the expected platform configuration variable is missing, Worldview skips rendering the platform status badge.

Subsystems and Services are tracked dynamically based on incoming `SubsystemStatus` and `ServiceStatus` messages. They do not require expected configuration mappings; instead, they appear in lists based on their `.DescriptiveLabel` or fallback UUID.

#### UCI MissionID Filtering

Worldview supports multi-tenant simulation execution by filtering incoming UCI messages by a derived `MissionID`.

1. The expected `MissionID` is derived by taking the `WORLDVIEW_MISSION_NAME` configuration variable and producing a UUIDv5 using the `WORLDVIEW_NAMESPACE_UUID` realm.
2. If a `MissionID` is configured, Worldview checks the `MissionID` header (`MessageHeader.MissionID.UUID`) of incoming UCI messages. Any message that does not match the configured `MissionID` is silently dropped.
3. If no `MissionID` is configured (the variable is explicitly unset or empty), filtering is disabled and Worldview renders all valid incoming UCI messages.
4. The active filter status is logged to the browser console during startup.

#### UCI common fields consumed

Worldview extracts the following common fields from all parsed UCI messages:

- `MessageHeader.Mode` identifies the system mode and is injected into the parsed state.

#### UCI health fields consumed

Worldview consumes the following fields from UCI messages in OMS LA CAL JSON format serialized with
schema element names:

- `SystemStatus.MessageData.SystemState` updates the platform status badge.
- `SubsystemStatus.MessageData.SubsystemID.UUID` identifies a subsystem row.
- `SubsystemStatus.MessageData.SubsystemID.DescriptiveLabel` defines the display name.
- `SubsystemStatus.MessageData.SubsystemState` updates the subsystem metric row state text.
- `ServiceStatus.MessageData.ServiceID.UUID` identifies a service row.
- `ServiceStatus.MessageData.ServiceID.DescriptiveLabel` defines the display name.
- `ServiceStatus.MessageData.ServiceState` updates the service metric row state text.

System state color mapping:

- `OPERATIONAL` → green
- `UNAVAILABLE`, `DEGRADED` → yellow
- `FAILED` → red
- `INACTIVE`, missing, or unrecognized values → unknown/offline presentation

Subsystem and Service state text color mapping:

- `OPERATE`, `OPERATE_RX_ONLY`, `OPERATE_TX_ONLY` → green text
- `PRE_INITIALIZATION` (Subsystem only), `INITIALIZATION`, `STANDBY`, `MAINTENANCE`,
  `CALIBRATION` (Subsystem only), `INITIATED_BIT` (Subsystem only), `DEGRADED` → yellow text
- `OFF`, `SHUTDOWN`, `NOT_INSTALLED` (Subsystem only) → red text
- `UNKNOWN`, missing, or unrecognized values → unknown presentation

#### UCI navigation fields consumed

Worldview consumes the following optional display fields from UCI messages in OMS LA CAL JSON format
serialized with schema element names:

- `NavigationReport.MessageData.SystemID.UUID` identifies the system owning the waypoint.
- `NavigationReport.MessageData.CurrentWaypoint.Latitude`, `.Longitude`, and `.Altitude` define the waypoint location in radians and meters.

#### UCI alert, EW log, and IR detection fields consumed

Worldview consumes the following optional display fields from UCI messages in OMS LA CAL JSON format
serialized with schema element names:

- `OperatorNotification.MessageData.OperatorNotificationID.UUID` identifies an
  alert when present.
- `OperatorNotification.MessageData.Title` provides the primary popup text.
- `OperatorNotification.MessageData.Details`, when present, provides secondary
  popup text.
- `OperatorNotification.MessageData.Category` and `.Severity` provide popup
  metadata and severity-specific styling. Recognized severities are
  `INFORMATIONAL`, `ADVISORY`, `CAUTION`, and `WARNING`; other values render
  with unknown severity styling.
- `OperatorNotification.MessageData.OccurrenceTimestamp` is retained in display
  state when present.
- `SignalReport.MessageHeader.Timestamp` provides a fallback EW log timestamp.
- `SignalReport.MessageData.SignalReportID.UUID` identifies an EW log row when
  present.
- `SignalReport.MessageData.Signal[].SignalID.UUID` identifies each reported
  signal when present.
- `SignalReport.MessageData.Signal[].SignalState` provides the displayed signal
  state.
- `SignalReport.MessageData.Signal[].InitialDetectionTimestamp` and
  `.LatestDetectionTimestamp` provide signal timing when present.
- `SignalReport.MessageData.Signal[].LocalTrackIdentifier` may contribute a
  local track identifier when present.
- `SignalReport.MessageData.Signal[].Parametrics` may contribute compact
  frequency, PRI, pulse width, PRF, and SNR text when present.
- `SignalReport.MessageData.Signal[].Modulation[]` may contribute compact
  modulation text when present.
- `ObservationMeasurementReport.MessageHeader.SystemID.UUID` identifies the sensor platform making the IR detection.
- `ObservationMeasurementReport.MessageHeader.Timestamp` provides a fallback IR log timestamp.
- `ObservationMeasurementReport.MessageData.ObservationMeasurementReportID.UUID` identifies the report.
- `ObservationMeasurementReport.MessageData.ObservationMeasurement[].Measurements[].MeasurementID.UUID` identifies individual measurements.
- `ObservationMeasurementReport.MessageData.ObservationMeasurement[].Measurements[].MeasurementKinematics.LOS_AzEl.Measurement.LineOfSight.Azimuth` and `.Elevation` provide the detection bearing.
- `ObservationMeasurementReport.MessageData.ObservationMeasurement[].Measurements[].MeasurementKinematics.LOS_AzEl.Reference` provides the detection bearing reference frame.

Operator notification popups remain visible for approximately five seconds,
with at most three visible at a time. RF signal report logs and IR detection logs retain the latest 100
entries and auto-scroll to the newest entry. IR detection bearing lines render on the map and fade after five seconds.

#### Supported Dead Reckoning Models

Worldview supports DIS world-frame dead reckoning models (DRM 2-5). Worldview does not extrapolate body-frame positional dead reckoning (DRM 6-9). When receiving a body-frame model, Worldview falls back to static positional rendering. Worldview extrapolates orientation (rotation via angular rates) for DRM 7 and 8.

| Value | String Label | Description | Supported |
|---|---|---|---|
| `1` | `Static` | Static / Non-moving | ✅ Yes |
| `2` | `DRM_FPW` | World Frame, Position, fixed rotation | ✅ Yes |
| `3` | `DRM_RPW` | World Frame, Position, varying rotation | ✅ Yes |
| `4` | `DRM_RVW` | World Frame, Velocity, varying rotation | ✅ Yes |
| `5` | `DRM_FVW` | World Frame, Velocity, fixed rotation | ✅ Yes |
| `6` | `DRM_FPB` | Body Frame, Position, fixed rotation | ❌ No (Position fallback to static) |
| `7` | `DRM_RPB` | Body Frame, Position, varying rotation | ⚠️ Partial (Orientation only, Position static) |
| `8` | `DRM_RVB` | Body Frame, Velocity, varying rotation | ⚠️ Partial (Orientation only, Position static) |
| `9` | `DRM_FVB` | Body Frame, Velocity, fixed rotation | ❌ No (Position fallback to static) |

#### Required CZML packet fields

Per CZML entity packet (non-document):

- `id` (string)
- `position` with exactly one supported representation:
  - `cartesian: [x, y, z]` (ECEF meters), or
  - `cartographicDegrees: [lon, lat, alt]`

Optional rendering metadata may be provided under `properties` (DIS timestamp, force ID,
DR model, velocity, acceleration, orientation, type metadata, appearance).

#### Validation and rejection behavior

- CZML packets with invalid/non-convertible position payload are dropped.
- `id: "document"` CZML packets are ignored.
- Recognized UCI root-wrapped messages are accepted without body validation at
  the WebSocket demux boundary. Field-level validation occurs when a renderer
  consumes a specific UCI message body.
- Missing or unrecognized `SystemStatus` and `SubsystemStatus` health fields do
  not reject the message; they render as unknown/offline health state.
- Missing or unrecognized `OperatorNotification` and `SignalReport` display
  fields do not reject the message; they render fallback alert/log text.
- Malformed JSON is ignored with a warning.
- Missing optional CZML metadata falls back to defaults where supported.

#### Delete semantics

- `delete: true` removes the matching entity and associated artifacts (trail,
  dome, RF pulse overlays).

#### Reliability and reconnect behavior

- Delivery semantics are **best-effort live stream** (no persistence/ack/replay
  guarantee from Worldview).
- On close/error, Worldview attempts reconnect every 2000 ms.
- Worldview avoids concurrent duplicate connection attempts.
- UCI platform and subsystem health UI resets to offline/unknown when the
  WebSocket disconnects before reconnecting.

#### Security assumptions

- No authentication is enforced by Worldview client code.
- Use trusted network boundaries or terminate TLS/auth upstream.

## Outputs

### Browser → Tileserver HTTP

- **Direction:** Output
- **External party:** PMTiles tileserver (`go-pmtiles`)
- **Transport:** HTTP
- **Default endpoint template:** `http://<host>:21501/v4/{z}/{x}/{y}.mvt`
- **Format:** Mapbox Vector Tile (`.mvt`)

#### Error handling

- Tile request failures surface as missing map tiles; entity rendering continues.

### Browser → Worldview static frontend

- **Direction:** Output (browser requests), Input (frontend serves)
- **External party:** Browser user agent
- **Transport:** HTTP
- **Default endpoint:** `http://<host>:21500`
- **Served assets:** built JS/CSS bundle, Cesium assets, `runtime-config.js`

#### Error handling

- Asset fetch failures prevent or degrade UI boot; no server-side recovery path
  exists in this static frontend container.

### Runtime configuration injection

- **Direction:** Input to browser app
- **Producer:** `docker/40-runtime-config.sh`
- **Consumer:** `window.__WORLDVIEW_CONFIG__`
- **Transport:** Static JS file (`runtime-config.js`)

#### Contract rules

- Only predefined `WORLDVIEW_*` keys are emitted.
- Unset keys are omitted; browser fallback defaults apply.
- Values are escaped for safe single-quoted JS string embedding.
