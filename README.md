# EcoSentry — 3D Sensor Mesh Network & Environmental Threat Monitoring System

> An autonomous 3D tactical command center and wireless sensor mesh network simulator designed for real-time environmental threat detection, acoustic localization, and dynamic packet rerouting across remote forestry reserves.

[![React](https://img.shields.io/badge/React-19.2-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev/)
[![Three.js](https://img.shields.io/badge/Three.js-0.186-black?style=flat-square&logo=three.js)](https://threejs.org/)
[![Vite](https://img.shields.io/badge/Vite-8.0-646CFF?style=flat-square&logo=vite&logoColor=white)](https://vitejs.dev/)
[![Supabase](https://img.shields.io/badge/Supabase-Auth%20%26%20Database-3ECF8E?style=flat-square&logo=supabase&logoColor=white)](https://supabase.com/)
[![Tests](https://img.shields.io/badge/Tests-84%20Passing%20(100%25)-success?style=flat-square&logo=node.js)](./test/meshNetwork.test.js)
[![License](https://img.shields.io/badge/License-MIT-blue?style=flat-square)](LICENSE)

---

## 🌲 Project Overview

### What is EcoSentry?
**EcoSentry** is an interactive, full-stack 3D environmental monitoring platform engineered to protect wildlife sanctuaries and remote forestry reserves. Because dense forests and remote reserves rarely have cellular coverage or continuous internet access, EcoSentry simulates a resilient, self-organizing **wireless sensor mesh network** (WSN). 

When poachers, illegal logging equipment, or unauthorized vehicles enter the reserve, deployed acoustic and seismic sensors detect the disturbance, compute source coordinates via multi-sensor fusion, and route encrypted alerts hop-by-hop across the mesh network directly to central Base Station command.

### Problem It Solves
- **Infrastructure Scarcity:** Eliminates reliance on centralized telecommunications by operating on an ad-hoc multi-hop mesh topology.
- **Single Point of Failure (SPOF):** Dynamically recalculates optimal packet delivery routes via Dijkstra's shortest-path algorithm if intermediate nodes run out of battery, experience interference, or suffer physical damage.
- **False Positive Overload:** Performs intelligent acoustic fusion and spatial deduplication to convert multiple simultaneous sensor hits into a single localized threat vector.
- **Intermittent Disconnects:** Employs Store-and-Forward packet queueing at each sensor node so zero data is lost during network partition events.

### Who Benefits?
- **Forest Rangers & Conservation Teams:** Instant situational awareness of threat locations with 3D elevation insight.
- **Wildlife Protection NGOs:** Non-invasive monitoring of endangered species corridors and acoustic habitat health.
- **Tactical Field Operations:** Data-driven dispatch coordination with base-station-confirmed notifications.

---

## 📸 Visuals & Architecture Preview

<div align="center">
  <img src="./docs/screenshots/hero.png" alt="EcoSentry Tactical Concept" width="400" />
  <p><em>EcoSentry Tactical Spatial Layering Concept</em></p>
</div>

### Application Views & Interface
| View | Description | Screenshot Status |
|---|---|---|
| **3D Tactical Canvas** | Real-time wireframe terrain, active sensor nodes, communication link lines, and animated packet paths. | *Add screenshot to `docs/screenshots/tactical_mesh.png`* |
| **3D Forest Simulation** | OrbitControls, elevation heightmaps, procedural vegetation, and 3D wildlife models along migratory trails. | *Add screenshot to `docs/screenshots/forest_view.png`* |
| **Sensor Telemetry Inspector** | Real-time voltage, battery level, signal SNR, active queue depth, and simulated hardware kill-switch. | *Add screenshot to `docs/screenshots/sensor_inspector.png`* |
| **Tactical Incident Overlay** | Fused threat telemetry, estimated coordinates, acoustic confidence, and dispatch status. | *Add screenshot to `docs/screenshots/incident_overlay.png`* |

> 🌐 **Live Demo:** *Deployment Pending (Configured for Vercel/Vite). You can run EcoSentry locally in 60 seconds by following the Quick Start guide below.*

---

## 🛠️ Technology Stack

| Layer | Technologies | Role & Purpose |
|---|---|---|
| **Frontend Framework** | **React 19.2**, **Vite 8** | High-performance component architecture with reactive state hooks and rapid HMR bundling. |
| **3D Rendering Engine** | **Three.js 0.186**, **@react-three/fiber 9**, **@react-three/drei 10** | GPU-accelerated WebGL 3D rendering of realistic forest terrain, tactical wireframes, dynamic lighting, and animated packet trajectories. |
| **Graph Algorithms & Networking** | **Custom Graph Engine** (`src/services/meshNetwork/`) | Dijkstra shortest-path solver, vertex-disjoint redundant route discovery, dynamic network partitioning, and store-and-forward queueing. |
| **Spatial Math & Physics** | **Vector Math & Raycasting** | 3D Euclidean distance calculations, terrain elevation interpolation, and raycast coordinate projection. |
| **Database & Auth** | **Supabase JS 2.119**, **Firebase 13** | PostgreSQL persistence for incident audit logs and threat history; role-based session authentication (Ranger vs Guest). |
| **Alert Notifications** | **@emailjs/browser 5.0** | Dispatching high-priority operational email alerts to field commanders upon base station packet confirmation. |
| **UI Components & Icons** | **Lucide React 1.59**, Custom CSS Glassmorphism | Crisp tactical iconography, slide-out accordions, and HUD monitoring panels. |
| **Automated Testing** | **Node.js Native Test Runner (`node --test`)** | Deterministic verification of graph algorithms, packet simulation, RBAC gates, and spatial math. |

---

## ✨ Implemented Core Features

### 1. Autonomous 3D Mesh Topology & Dynamic Graph Construction
- Deploys a deterministic 28-node sensor topology (`S-001` through `S-028`) surrounding an operational `BASE` Station.
- Dynamically evaluates pairwise 3D Euclidean distances against bidirectional communication range thresholds (`min(rangeA, rangeB)`).
- Automatically updates adjacency matrices and edge states (`active`, `degraded`, `inactive`).

### 2. Multi-Hop Dijkstra Routing with Resilient Dynamic Failover
- Solves minimum-hop transmission routes from any sensor node to the central Base Station in $<2\text{ms}$.
- **Dynamic Failover:** If an intermediate sensor fails during packet transit, in-flight packets immediately recalculate alternative valid routes without dropping the message.
- **Vertex-Disjoint Redundancy:** Evaluates network resilience by computing completely independent alternative paths sharing zero intermediate nodes.

### 3. Acoustic Event Detection & Triangulation Fusion
- Simulates realistic sound attenuation across 3D terrain elevation for environmental noises (chainsaws, rifle shots, vehicular rumble).
- Combines simultaneous multi-sensor detections into a single **fused incident object**.
- Calculates inverse-distance-weighted source coordinates and circular error probable (CEP) uncertainty radii.

### 4. Resilient Store-and-Forward Packet Queueing
- When a catastrophic multi-node failure isolates a sector from the Base Station, messages are buffered inside the originating sensor's local queue.
- Prioritizes critical P0 threat events over routine telemetry.
- Automatically flushes and retransmits queued packets as soon as mesh connectivity is restored.

### 5. Interactive Hardware Failure Simulation
- Click any sensor on the 3D tactical map to open the **Sensor Telemetry Inspector**.
- Toggle simulated hardware failure (`Simulate Failure`) to instantly sever communication links, trigger live graph rerouting, and observe network degradation telemetry.

### 6. Drag-and-Drop Tactical Incident Placement
- Drag incident markers from the command toolbox directly onto the 3D terrain canvas.
- Uses raycasting to map 2D pointer coordinates accurately to 3D world space.
- Triggers acoustic detection sweeps across nearby sensors and visualizes packet traversal to Base Station.

### 7. Base-Station-Confirmed Email Notifications
- Decouples threat creation from alerting: notifications are dispatched via EmailJS **strictly when the packet successfully reaches the Base Station**.
- Suppresses notification spam if a packet is intercepted or dropped.

### 8. Role-Based Access Control (RBAC)
- **Ranger Mode:** Full administrative access to sensor configurations, threshold tuning, and email alert channels.
- **Guest / Observer Mode:** Read-only exploration of the 3D environment with notification dispatching safely locked.

---

## 🏗️ System Architecture

```mermaid
flowchart TD
    subgraph Environment ["3D Spatial Simulation"]
        A[User Drag-and-Drop Threat / Sensor Trigger] --> B[3D Raycasting & Terrain Coordinate Hit]
        B --> C[Acoustic Wavefront Propagation]
    end

    subgraph SensorArray ["Sensor Array & Fusion Engine"]
        C --> D1[Sensor S-012 Detection]
        C --> D2[Sensor S-018 Detection]
        C --> D3[Sensor S-020 Detection]
        D1 & D2 & D3 --> E[Incident Fusion & Spatial Triangulation]
        E --> F[De-duplicated Fused Incident]
    end

    subgraph MeshEngine ["Mesh Routing Engine"]
        F --> G[Select Closest Operational Origin Node]
        G --> H{Network Connected to Base?}
        H -- Yes --> I[Dijkstra Shortest-Path Computation]
        H -- Partitioned --> J[Store-and-Forward Local Sensor Queue]
        J -- Network Restored --> I
        I --> K[Hop-by-Hop Animated Packet Transit]
        K --> L[Base Station Receiver]
    end

    subgraph Dispatch ["Persistence & Notification"]
        L --> M[Supabase PostgreSQL Incident Log]
        L --> N{RBAC Permission & Mode Check}
        N -- Ranger Mode --> O[EmailJS Tactical Email Dispatch]
        N -- Guest Mode --> P[Suppressed Notification Log]
        L --> Q[HUD Analytics & Incident History Table]
    end
```

---

## 📁 Project Structure

```
ecosentry/
├── public/
│   ├── assets/              # Terrain heightmaps, textures, HDRI skyboxes
│   └── favicon.svg          # Application vector brand mark
├── src/
│   ├── assets/              # Brand hero imagery and illustrations
│   ├── components/
│   │   ├── forest3d/        # 3D Forest Simulation (Terrain, Vegetation, Wildlife)
│   │   ├── tactical/        # Tactical Command View (Wireframe, Mesh Links, Packets)
│   │   ├── AnalyticsView.jsx
│   │   ├── IncidentHistoryTable.jsx
│   │   ├── SensorHealthPanel.jsx
│   │   ├── SensorManagementView.jsx
│   │   ├── ThreatAlertsPanel.jsx
│   │   └── TopNav.jsx
│   ├── data/
│   │   ├── mockData.js      # Baseline sensor topologies and sample incidents
│   │   └── toolboxEvents.js # Threat categories (Chainsaw, Gunshot, Vehicle, Fire)
│   ├── services/
│   │   ├── meshNetwork/     # Core Graph & Networking Engine
│   │   │   ├── acousticCoverage.js
│   │   │   ├── acousticDetection.js
│   │   │   ├── dijkstra.js
│   │   │   ├── distanceMath.js
│   │   │   ├── graphBuilder.js
│   │   │   ├── incidentFusion.js
│   │   │   ├── packetSimulator.js
│   │   │   └── storeAndForward.js
│   │   ├── authService.js   # RBAC & Supabase Auth integration
│   │   ├── dbService.js     # Supabase DB operations
│   │   └── emailService.js  # Base-station-confirmed EmailJS alerting
│   ├── App.jsx              # Main dashboard state & orchestration
│   ├── Login.jsx            # Ranger/Guest authentication view
│   └── main.jsx             # React entrypoint
├── test/
│   └── meshNetwork.test.js  # 84-test comprehensive unit test suite
├── package.json
└── vite.config.js
```

---

## ⚡ Installation & Quick Start

### Prerequisites
- **Node.js:** v18.0.0 or higher (v20+ recommended)
- **npm:** v9.0.0 or higher

### 1. Clone the Repository
```bash
git clone https://github.com/aryaagowda-sudo/ecosentry.git
cd ecosentry
```

### 2. Install Dependencies
```bash
npm install
```

### 3. Configure Environment Variables
Copy the example environment template:
```bash
cp .env.example .env
```
Open `.env` and fill in your optional EmailJS and Supabase credentials (the application runs completely offline in guest/demo mode if left empty):
```env
# EmailJS Notification Service (Optional)
VITE_EMAILJS_SERVICE_ID=your_emailjs_service_id
VITE_EMAILJS_TEMPLATE_ID=your_emailjs_template_id
VITE_EMAILJS_PUBLIC_KEY=your_emailjs_public_key
VITE_EMAILJS_TO_EMAIL=operations@ecosentry.reserve

# Supabase Auth & Database (Optional)
VITE_SUPABASE_URL=https://your-project-id.supabase.co
VITE_SUPABASE_ANON_KEY=your_supabase_anon_key
```

### 4. Run the Development Server
```bash
npm run dev
```
Open your browser to:
👉 **`http://localhost:5173`**

---

## 🧪 Testing

EcoSentry includes an exhaustive automated test suite verified with Node's native test runner (`node --test`), requiring zero external test runners or mock libraries.

Run the test suite:
```bash
npm test
```

### Test Coverage Highlights (84 Tests Across 20 Suites)
- **3D Coordinate & Distance Mathematics:** Validates Euclidean distance formulas and bijection between 2D grid and 3D world space.
- **Sensor Topology Invariants:** Validates deterministic coordinate layouts and range bounds.
- **Mesh Graph Construction:** Verifies dynamic bidirectional link generation and deactivation on node failure.
- **Dijkstra Optimality:** Validates shortest-path computation, multi-hop routing, and disconnected graph detection.
- **Acoustic Event Detection & Triangulation:** Tests sound attenuation, multi-sensor detection filtering, and CEP centroid estimation.
- **Packet Transmission & Failover:** Tests dynamic packet rerouting mid-transit upon sensor death.
- **Store-and-Forward Buffering:** Tests queue capacity, priority preemption, and automated queue drain upon reconnection.
- **RBAC Security Gates:** Validates strict suppression of administrative actions and alert dispatches when running in Guest mode.

---

## 🗺️ Future Roadmap

- [ ] **Hardware Bridge:** Real-time serial/MQTT interface for ESP32 and LoRaWAN physical hardware sensors.
- [ ] **Autonomous Drone Intercept:** Compute and visualize shortest-time drone intercept paths to threat coordinates.
- [ ] **Offline PWA & Local Storage:** Full offline progressive web app support with IndexedDB incident synchronization.
- [ ] **Thermal Camera Feeds:** Simulated WebRTC thermal imaging overlays for night-vision intrusion confirmation.

---

## 📜 License & Acknowledgments

This project is open-source and available under the [MIT License](LICENSE).

Developed with precision by **[Arya Kumar A](https://github.com/aryaagowda-sudo)**.
