import type { PluginManifest } from "../../plugins/manifest.js";

export const terminalOperations: NonNullable<
  PluginManifest["contributes"]
>["operations"] = {
  actions: [
    {
      id: "ssh-terminal.check-login",
      titleKey: "operations.check.title",
      icon: "LogIn",
      scope: "host",
      risk: "read",
      permission: "sessions",
      hostAccess: "connect",
      when: {
        settings: {
          enableTerminal: true,
          loginCheck: true,
        },
      },
      surfaces: {
        assistant: true,
        mcp: true,
      },
    },
    {
      id: "ssh-terminal.run-command",
      titleKey: "operations.run.title",
      descriptionKey: "operations.run.description",
      icon: "TerminalSquare",
      scope: "host",
      risk: "change",
      permission: "sessions",
      hostAccess: "connect",
      timeoutMs: 630000,
      inputs: [
        {
          key: "command",
          type: "textarea",
          labelKey: "operations.run.command",
          required: true,
        },
        {
          key: "timeoutSec",
          type: "number",
          labelKey: "operations.run.timeout",
          default: 60,
          min: 1,
          max: 600,
        },
      ],
      when: {
        settings: {
          enableTerminal: true,
        },
      },
      surfaces: {
        assistant: true,
        mcp: true,
        palette: false,
      },
    },
    {
      id: "ssh-terminal.open-session",
      titleKey: "operations.open.title",
      descriptionKey: "operations.open.description",
      icon: "SquareTerminal",
      scope: "host",
      risk: "change",
      permission: "sessions",
      hostAccess: "connect",
      when: {
        settings: {
          enableTerminal: true,
        },
      },
      surfaces: {
        assistant: true,
        mcp: true,
        palette: false,
      },
    },
    {
      id: "ssh-terminal.send-input",
      titleKey: "operations.send.title",
      descriptionKey: "operations.send.description",
      icon: "SquareTerminal",
      scope: "resource",
      resource: "ssh-terminal.session",
      risk: "change",
      permission: "sessions",
      hostAccess: "connect",
      inputs: [
        {
          key: "text",
          type: "textarea",
          labelKey: "operations.send.text",
          required: true,
        },
        {
          key: "enter",
          type: "boolean",
          labelKey: "operations.send.enter",
          default: true,
        },
        {
          key: "waitSec",
          type: "number",
          labelKey: "operations.send.wait",
          default: 3,
          min: 1,
          max: 30,
        },
      ],
      when: {
        settings: {
          enableTerminal: true,
        },
      },
      surfaces: {
        assistant: true,
        mcp: true,
        palette: false,
      },
    },
    {
      id: "ssh-terminal.read-screen",
      titleKey: "operations.screen.title",
      descriptionKey: "operations.screen.description",
      icon: "SquareTerminal",
      scope: "resource",
      resource: "ssh-terminal.session",
      risk: "read",
      permission: "sessions",
      hostAccess: "connect",
      when: {
        settings: {
          enableTerminal: true,
        },
      },
      surfaces: {
        assistant: true,
        mcp: true,
        palette: false,
      },
    },
    {
      id: "ssh-terminal.close-session",
      titleKey: "operations.close.title",
      descriptionKey: "operations.close.description",
      icon: "SquareTerminal",
      scope: "resource",
      resource: "ssh-terminal.session",
      risk: "change",
      permission: "sessions",
      hostAccess: "connect",
      when: {
        settings: {
          enableTerminal: true,
        },
      },
      surfaces: {
        assistant: true,
        mcp: true,
        palette: false,
      },
    },
    {
      id: "ssh-terminal.recent-commands",
      titleKey: "operations.history.title",
      icon: "History",
      scope: "host",
      risk: "read",
      permission: "history",
      hostAccess: "connect",
      when: {
        settings: {
          enableTerminal: true,
        },
      },
      surfaces: {
        palette: false,
      },
    },
    {
      id: "ssh-terminal.sessions",
      titleKey: "operations.sessions.title",
      icon: "SquareTerminal",
      scope: "host",
      risk: "read",
      permission: "sessions",
      hostAccess: "connect",
      when: {
        settings: {
          enableTerminal: true,
        },
      },
      surfaces: {
        assistant: true,
        mcp: true,
        palette: false,
      },
    },
  ],
  signals: [
    {
      id: "ssh-terminal.login",
      titleKey: "operations.login.title",
      read: "ssh-terminal.check-login",
      scope: "host",
      kind: "status",
      refreshSec: 600,
    },
  ],
  resources: [
    {
      id: "ssh-terminal.session",
      titleKey: "operations.session.title",
      icon: "SquareTerminal",
      list: "ssh-terminal.sessions",
      key: "id",
      name: "name",
      status: "state",
      columns: [
        {
          key: "state",
          titleKey: "operations.session.state",
          type: "status",
        },
        {
          key: "started",
          titleKey: "operations.session.started",
        },
      ],
    },
  ],
};
