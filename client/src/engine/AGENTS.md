# Engine state

- Every observable GRE mutation publishes through the external-store boundary.
  Add a publication contract test when exposing a new mutation family.
- Stack zone membership is top-first. The board projection preserves this order, and the stack panel marks its first visible entry as the next to resolve. When a zone row trails new ability objects, the accumulator preserves their incoming batch order above older entries until explicit membership arrives. Object refreshes retain that fallback order; deletion, stack exit and full state replacement retire it.
