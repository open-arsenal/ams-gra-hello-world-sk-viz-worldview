# UCI JSON Multiplexing over Graupel WebSocket

## Context
Graupel acts as a visualization server translating both DIS scene truth and perceived UCI state into a visual feed for Worldview. The existing Worldview client expects a stream of CZML JSON packets over a WebSocket (`ws://<host>:21400`). 

To support the addition of UCI message data (`SystemStatus`, `SubsystemStatus`, `OperatorNotification`, and spatial perception like `ESM_Activity` and `PO_Activity`), we needed to decide how Graupel transports this data to Worldview, and how Worldview processes it.

## Decision
**We will multiplex root-wrapped UCI JSON messages over the existing CZML WebSocket connection.**

Worldview will evaluate incoming JSON objects on the socket. 
- If the object contains a standard CZML field like `"id"`, it is parsed as a DIS scene truth entity.
- If the object contains a recognized UCI root key (e.g., `{"SystemStatus": { ... }}`), it is routed to a custom UCI parsing pipeline within the client.

All UCI messages received via this stream are explicitly bound to the `WORLDVIEW_OWNSHIP_DIS_ENTITY_ID`.

## Rationale
1. **Connection Simplicity:** Reusing the single WebSocket avoids adding secondary connection retry, lifecycle, and synchronization logic to the Worldview client.
2. **Schema Fidelity:** By passing the UCI JSON directly rather than trying to arbitrarily stuff non-spatial data (like system health and text alerts) into CZML custom properties, we preserve the clear structure provided by the UCI messages in OMS LA CAL JSON format.
3. **Client-side Control:** Worldview takes ownership of rendering complex tactical geometries (frustums, coverage spheres, velocity vectors) natively using Cesium primitives, rather than relying on Graupel to generate massive static CZML geometry updates.

## UI Mapping

**Implemented:**
- **`SystemStatus`**: Floating, angled badge centered below the top banner.
- **`SubsystemStatus`**: Red/Yellow/Green stoplight tree in the side panel.
- **`ServiceStatus`**: Red/Yellow/Green stoplight tree in the side panel.
- **`OperatorNotification`**: Temporary popup banners overlaying the 3D view, positioned ~1/3 down the screen.
- **`SignalReport` (Log)**: Appended to an EW log list in the right-hand "Perceived Data" panel.
- **`ObservationMeasurementReport`**: Solid 3D LOS ray originating from ownship.

**Planned (Not Yet Implemented):**
- **`SignalReport` (3D)**: Temporarily flashes the RF footprint sphere.
- **`NavigationReport`**: Solid magenta 3D diamond target for the active waypoint.
