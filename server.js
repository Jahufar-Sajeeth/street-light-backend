const WebSocket = require('ws');
const express = require('express');
const cors = require('cors');

const app = express();
app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 8080;
const server = app.listen(PORT, () => {
  console.log(`🚀 IoT Street Light Gateway Server running on port ${PORT}`);
});

// WebSocket Server
const wss = new WebSocket.Server({ server });

// Store connections
const esp32Connections = new Map(); // deviceId -> WebSocket
const dashboardConnections = new Map(); // deviceId -> Set of WebSockets

wss.on('connection', (ws, req) => {
  const url = req.url;
  console.log(`📡 New connection: ${url}`);

  // ESP32 devices connect with: ws://server:8080/device/device1
  if (url.startsWith('/device/')) {
    const deviceId = url.replace('/device/', '');
    esp32Connections.set(deviceId, ws);
    console.log(`✅ ESP32 ${deviceId} connected`);

    // Notify all dashboards watching this device
    if (dashboardConnections.has(deviceId)) {
      dashboardConnections.get(deviceId).forEach(dashboard => {
        if (dashboard.readyState === WebSocket.OPEN) {
          dashboard.send(JSON.stringify({ 
            type: 'status', 
            status: 'connected',
            deviceId 
          }));
        }
      });
    }

    ws.on('message', (message) => {
      console.log(`📨 From ESP32 ${deviceId}:`, message.toString());
      
      // Forward to all dashboards watching this device
      if (dashboardConnections.has(deviceId)) {
        dashboardConnections.get(deviceId).forEach(dashboard => {
          if (dashboard.readyState === WebSocket.OPEN) {
            dashboard.send(JSON.stringify({
              type: 'device_message',
              deviceId,
              data: message.toString()
            }));
          }
        });
      }
    });

    ws.on('close', () => {
      esp32Connections.delete(deviceId);
      console.log(`❌ ESP32 ${deviceId} disconnected`);
      
      // Notify all dashboards
      if (dashboardConnections.has(deviceId)) {
        dashboardConnections.get(deviceId).forEach(dashboard => {
          if (dashboard.readyState === WebSocket.OPEN) {
            dashboard.send(JSON.stringify({ 
              type: 'status', 
              status: 'disconnected',
              deviceId 
            }));
          }
        });
      }
    });

    ws.on('error', (error) => {
      console.error(`⚠️ ESP32 ${deviceId} error:`, error.message);
    });
  }

  // Dashboard connects with: ws://server:8080/dashboard/device1
  else if (url.startsWith('/dashboard/')) {
    const deviceId = url.replace('/dashboard/', '');
    
    // Initialize set for this device if doesn't exist
    if (!dashboardConnections.has(deviceId)) {
      dashboardConnections.set(deviceId, new Set());
    }
    dashboardConnections.get(deviceId).add(ws);
    
    console.log(`🖥️  Dashboard connected for ${deviceId}`);

    // Send current device status
    const esp32 = esp32Connections.get(deviceId);
    const status = (esp32 && esp32.readyState === WebSocket.OPEN) ? 'connected' : 'disconnected';
    ws.send(JSON.stringify({ type: 'status', status, deviceId }));

    ws.on('message', (message) => {
      console.log(`📨 From Dashboard for ${deviceId}:`, message.toString());
      
      // Forward to ESP32 if connected
      const esp32 = esp32Connections.get(deviceId);
      if (esp32 && esp32.readyState === WebSocket.OPEN) {
        esp32.send(message);
        console.log(`✉️  Forwarded to ESP32 ${deviceId}`);
      } else {
        ws.send(JSON.stringify({ 
          type: 'error', 
          message: 'Device not connected',
          deviceId 
        }));
      }
    });

    ws.on('close', () => {
      if (dashboardConnections.has(deviceId)) {
        dashboardConnections.get(deviceId).delete(ws);
        if (dashboardConnections.get(deviceId).size === 0) {
          dashboardConnections.delete(deviceId);
        }
      }
      console.log(`❌ Dashboard disconnected for ${deviceId}`);
    });

    ws.on('error', (error) => {
      console.error(`⚠️ Dashboard error for ${deviceId}:`, error.message);
    });
  }

  else {
    console.log('❓ Unknown connection type, closing...');
    ws.close();
  }
});

// REST API endpoints
app.get('/api/devices', (req, res) => {
  const devices = [
    { 
      id: 'device1', 
      name: 'Guard Room 1 - Main Entrance', 
      connected: esp32Connections.has('device1') && esp32Connections.get('device1').readyState === WebSocket.OPEN,
      dashboards: dashboardConnections.has('device1') ? dashboardConnections.get('device1').size : 0
    },
    { 
      id: 'device2', 
      name: 'Guard Room 2 - FGS', 
      connected: esp32Connections.has('device2') && esp32Connections.get('device2').readyState === WebSocket.OPEN,
      dashboards: dashboardConnections.has('device2') ? dashboardConnections.get('device2').size : 0
    },
    { 
      id: 'device3', 
      name: 'Guard Room 3 - Kumbura Side Entrance', 
      connected: esp32Connections.has('device3') && esp32Connections.get('device3').readyState === WebSocket.OPEN,
      dashboards: dashboardConnections.has('device3') ? dashboardConnections.get('device3').size : 0
    }
  ];
  res.json(devices);
});

app.get('/api/device/:id', (req, res) => {
  const deviceId = req.params.id;
  const esp32 = esp32Connections.get(deviceId);
  const connected = esp32 && esp32.readyState === WebSocket.OPEN;
  
  res.json({
    id: deviceId,
    connected,
    dashboards: dashboardConnections.has(deviceId) ? dashboardConnections.get(deviceId).size : 0
  });
});

app.get('/health', (req, res) => {
  res.json({ 
    status: 'ok', 
    timestamp: new Date().toISOString(),
    connections: {
      esp32: esp32Connections.size,
      dashboards: Array.from(dashboardConnections.values()).reduce((sum, set) => sum + set.size, 0)
    }
  });
});

// Handle shutdown gracefully
process.on('SIGTERM', () => {
  console.log('🛑 SIGTERM received, closing server...');
  server.close(() => {
    console.log('✅ Server closed');
    process.exit(0);
  });
});