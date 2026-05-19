"use client";
// Native browser SIP softphone — talks WebRTC to CloudTalk's SIP trunk.
// Each agent has SIP credentials issued from CloudTalk Dashboard → Agents → <agent> → SIP credentials.
// We store them on profiles (sip_username, sip_password) — server-only column would be safer in prod.
//
// SCAFFOLD STATUS: lifecycle + state machine wired. Production-ready hardening
// (network drops, transfer/conference, MOH, ringtone, DTMF) is a follow-up pass.

import { UserAgent, Registerer, Inviter, Invitation, SessionState, URI } from "sip.js";

export type CallState =
  | { kind: "idle" }
  | { kind: "registering" }
  | { kind: "registered" }
  | { kind: "outbound-ringing"; to: string; session: Inviter }
  | { kind: "inbound-ringing"; from: string; session: Invitation }
  | { kind: "in-call"; remote: string; session: Inviter | Invitation; startedAt: number }
  | { kind: "ended"; remote: string; endedAt: number }
  | { kind: "error"; message: string };

export type SoftphoneConfig = {
  wssServer: string;        // e.g. wss://sip.cloudtalk.io:7443
  sipDomain: string;        // e.g. cloudtalk.io
  username: string;         // SIP username (from CloudTalk)
  password: string;         // SIP password
  displayName?: string;
};

export type SoftphoneEvents = {
  onState: (s: CallState) => void;
  onRemoteAudio: (stream: MediaStream) => void;
};

export class SoftphoneClient {
  private ua: UserAgent | null = null;
  private registerer: Registerer | null = null;
  private state: CallState = { kind: "idle" };

  constructor(private cfg: SoftphoneConfig, private events: SoftphoneEvents) {}

  private setState(s: CallState) {
    this.state = s;
    this.events.onState(s);
  }

  async connect() {
    this.setState({ kind: "registering" });

    const uri = UserAgent.makeURI(`sip:${this.cfg.username}@${this.cfg.sipDomain}`);
    if (!uri) throw new Error("Bad SIP URI");

    this.ua = new UserAgent({
      uri,
      transportOptions: { server: this.cfg.wssServer },
      authorizationUsername: this.cfg.username,
      authorizationPassword: this.cfg.password,
      displayName: this.cfg.displayName,
      delegate: {
        onInvite: (invitation) => this.handleIncoming(invitation),
      },
    });

    await this.ua.start();

    this.registerer = new Registerer(this.ua);
    this.registerer.stateChange.addListener((newState) => {
      if (newState === "Registered") this.setState({ kind: "registered" });
      else if (newState === "Unregistered") this.setState({ kind: "idle" });
    });
    await this.registerer.register();
  }

  async disconnect() {
    try { await this.registerer?.unregister(); } catch {}
    try { await this.ua?.stop(); } catch {}
    this.ua = null;
    this.setState({ kind: "idle" });
  }

  async dial(toNumber: string) {
    if (!this.ua) throw new Error("Softphone not connected");
    const uri = UserAgent.makeURI(`sip:${toNumber}@${this.cfg.sipDomain}`);
    if (!uri) throw new Error("Bad destination");

    const inviter = new Inviter(this.ua, uri, {
      sessionDescriptionHandlerOptions: { constraints: { audio: true, video: false } },
    });
    this.attachMediaListeners(inviter);
    inviter.stateChange.addListener((s) => this.onSessionState(inviter, toNumber, s));
    await inviter.invite();
    this.setState({ kind: "outbound-ringing", to: toNumber, session: inviter });
  }

  async answer() {
    if (this.state.kind !== "inbound-ringing") return;
    await this.state.session.accept({
      sessionDescriptionHandlerOptions: { constraints: { audio: true, video: false } },
    });
  }

  async hangup() {
    if (this.state.kind === "outbound-ringing") await this.state.session.cancel();
    else if (this.state.kind === "inbound-ringing") await this.state.session.reject();
    else if (this.state.kind === "in-call") {
      const s: any = this.state.session;
      if (typeof s.bye === "function") await s.bye();
    }
  }

  sendDtmf(digit: string) {
    if (this.state.kind !== "in-call") return;
    const sdh: any = (this.state.session as any).sessionDescriptionHandler;
    if (sdh?.sendDtmf) sdh.sendDtmf(digit);
  }

  private handleIncoming(invitation: Invitation) {
    const from = invitation.remoteIdentity.uri.user ?? "unknown";
    this.attachMediaListeners(invitation);
    invitation.stateChange.addListener((s) => this.onSessionState(invitation, from, s));
    this.setState({ kind: "inbound-ringing", from, session: invitation });
  }

  private onSessionState(session: Inviter | Invitation, remote: string, s: SessionState) {
    if (s === SessionState.Established) {
      this.setState({ kind: "in-call", remote, session, startedAt: Date.now() });
    } else if (s === SessionState.Terminated) {
      this.setState({ kind: "ended", remote, endedAt: Date.now() });
      setTimeout(() => this.setState({ kind: "registered" }), 800);
    }
  }

  private attachMediaListeners(session: Inviter | Invitation) {
    session.stateChange.addListener((s) => {
      if (s !== SessionState.Established) return;
      const pc: RTCPeerConnection | undefined = (session as any).sessionDescriptionHandler?.peerConnection;
      if (!pc) return;
      const stream = new MediaStream();
      pc.getReceivers().forEach((r) => { if (r.track) stream.addTrack(r.track); });
      this.events.onRemoteAudio(stream);
    });
  }
}
