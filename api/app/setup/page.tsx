"use client";

import { useEffect, useState, type FormEvent } from "react";

type SetupState = { initialized: boolean; canSetup: boolean };

export default function SetupPage() {
  const [state, setState] = useState<SetupState | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  // 页面只显示初始化状态；真正的拥有者校验和“只能初始化一次”都在服务端执行。
  useEffect(() => {
    fetch("/api/v1?view=setup", { credentials: "include", cache: "no-store" })
      .then((response) => response.json())
      .then((value) => setState(value as SetupState))
      .catch(() => setError("暂时无法连接数据服务，请稍后刷新页面。"));
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    setError("");
    const fields = new FormData(formElement);
    const password = String(fields.get("password") || "");
    // 浏览器自动填充也可能绕过输入框长度约束，提交前明确指出需要修正的字段；服务端仍独立校验。
    const username = String(fields.get("username") || "").trim();
    if (!/^[A-Za-z0-9._-]{3,40}$/.test(username)) { setError("登录账号需为 3–40 位英文、数字或 ._-，不能填写邮箱。"); return; }
    if (password !== fields.get("confirmPassword")) { setError("两次输入的密码不一致。"); return; }
    if (password.length < 12) { setError("管理员密码至少需要 12 位。"); return; }
    if (password.length > 128) { setError("管理员密码最多允许 128 位。"); return; }
    setSaving(true);
    try {
      const response = await fetch("/api/v1", {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "bootstrap.create", username, displayName: fields.get("displayName"), password }),
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || "初始化失败");
      setState({ initialized: true, canSetup: false });
      formElement.reset();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "初始化失败，请重试。"); }
    finally { setSaving(false); }
  }

  return <main className="setup-shell">
    <div className="setup-brand"><span className="setup-mark">●</span><span>轨道 <small>PROJECT DESK</small></span></div>
    <section className="setup-card">
      <div className="setup-overline">数据服务设置</div>
      <h1>{state?.initialized ? "管理员已就绪" : "建立第一个管理员"}</h1>
      {!state && !error && <p>正在检查初始化状态…</p>}
      {state?.initialized && <><p>账号初始化已完成。请返回工作台登录；后续成员和产品线均在工作台内管理。</p><a className="setup-link" href="https://project-workbench-20261012.xixuebin.chatgpt.site/">打开项目与任务工作台 →</a></>}
      {state && !state.initialized && !state.canSetup && <p>只有本站点拥有者可完成首次设置。请先通过 ChatGPT 登录此私有站点，再刷新页面。</p>}
      {state?.canSetup && <><p>此步骤只执行一次。请设置自己的管理员账号，不要把密码发送到聊天或写入文档。</p>
        <form onSubmit={submit} className="setup-form">
          <label>登录账号<input name="username" required minLength={3} maxLength={40} pattern="[A-Za-z0-9._-]+" autoComplete="username" placeholder="例如 team-admin（不能填写邮箱）" /></label>
          <label>显示名称<input name="displayName" required maxLength={60} placeholder="例如 项目管理员" /></label>
          <label>管理员密码（12–128 位）<input name="password" required type="password" minLength={12} maxLength={128} autoComplete="new-password" /></label>
          <label>确认密码<input name="confirmPassword" required type="password" minLength={12} maxLength={128} autoComplete="new-password" /></label>
          <button disabled={saving} type="submit">{saving ? "正在创建…" : "创建管理员"}</button>
        </form>
      </>}
      {error && <p className="setup-error" role="alert">{error}</p>}
    </section>
    <p className="setup-foot">项目与任务数据在独立数据库中保存，成员访问受产品线权限控制。</p>
  </main>;
}
