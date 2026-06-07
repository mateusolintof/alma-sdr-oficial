.nodes[]
| . as $n
| ( ($n.parameters // {}) | tostring ) as $blob
| select($blob | test("chatwoot_conversation_id"))
| $n.name + "  (" + $n.type + ")"
