.connections | to_entries[] as $e
| ($e.value.main // []) | to_entries[] as $o
| $o.value[]
| select(.node == $TARGET)
| $e.key + " [out " + ($o.key|tostring) + "] -> " + $TARGET
