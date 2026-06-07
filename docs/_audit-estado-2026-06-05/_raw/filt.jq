.nodes[] | [
  .name,
  "creds=" + ((.credentials // {}) | keys | join(",")),
  "executeOnce=" + ((.executeOnce // false) | tostring),
  "alwaysOutput=" + ((.alwaysOutputData // false) | tostring),
  "retryOnFail=" + ((.retryOnFail // false) | tostring)
] | join(" | ")
