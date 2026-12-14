#include "LocalApi.h"

#include <ESPmDNS.h>
#include <WebServer.h>

#include "Gate.h"

namespace {

WebServer gServer(80);
Gate* gGate = nullptr;
const char* gUser = nullptr;
const char* gPassword = nullptr;

const char kPage[] PROGMEM = R"html(<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Portão (local)</title>
<style>body{margin:0;min-height:100vh;display:grid;place-content:center;gap:18px;background:#0f1012;color:#f2f2f0;
font:16px system-ui,sans-serif;text-align:center}button{width:260px;height:60px;border:0;border-radius:30px;
background:#f2f2f0;color:#0f1012;font-size:18px;font-weight:600}button:disabled{background:#222327;color:#686b72}</style>
</head><body><h1>Portão</h1><p id="s">…</p><button id="b" disabled>Acionar</button>
<script>
const s=document.getElementById('s'),b=document.getElementById('b');
const show=e=>{s.textContent=e.moving?'Em movimento':e.open?'Aberto':'Fechado';b.disabled=e.moving};
const load=()=>fetch('/state').then(r=>r.json()).then(show).catch(()=>{s.textContent='Sem conexão';b.disabled=true});
b.onclick=()=>{b.disabled=true;fetch('/pulse',{method:'POST'}).then(r=>r.json()).then(show).catch(load)};
load();setInterval(load,1000);
</script></body></html>)html";

bool authorized() {
  if (gServer.authenticate(gUser, gPassword)) return true;
  gServer.requestAuthentication(BASIC_AUTH, "gate");
  return false;
}

void sendState() {
  char json[64];
  snprintf(json, sizeof(json), "{\"open\":%s,\"moving\":%s}", gGate->isOpen() ? "true" : "false",
           gGate->isMoving() ? "true" : "false");
  gServer.send(200, "application/json", json);
}

}  // namespace

namespace local_api {

void begin(Gate& gate, const char* user, const char* password) {
  gGate = &gate;
  gUser = user;
  gPassword = password;

  gServer.on("/", HTTP_GET, [] {
    if (authorized()) gServer.send_P(200, "text/html", kPage);
  });
  gServer.on("/state", HTTP_GET, [] {
    if (authorized()) sendState();
  });
  gServer.on("/pulse", HTTP_POST, [] {
    if (!authorized()) return;
    gGate->pulse();
    sendState();
  });
  gServer.begin();
  if (MDNS.begin("gate")) Serial.println("Local page: http://gate.local");
}

void update() { gServer.handleClient(); }

}  // namespace local_api
