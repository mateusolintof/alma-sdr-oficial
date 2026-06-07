.nodes[]
| select(
    (.type | test("toolWorkflow|executeWorkflow"))
    or (((.parameters.workflowId.value // .parameters.workflowId // "")) == "IEwWtUlgZb98zZnQ")
  )
| [
    "NODE: " + .name,
    "type=" + .type,
    "wfId=" + ((.parameters.workflowId.value // .parameters.workflowId // "?") | tostring)
  ] | join(" | ")
