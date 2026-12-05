/** 识别没有项目工作区和委派深度的辅助模型会话。 */
export function isAuditSession(header) {
  return header.origin === 'subagent' && header.cwd === undefined && (header.delegationDepth ?? 0) === 0
}
