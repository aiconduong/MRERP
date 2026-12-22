import type { ReactionKind } from '../types'

export const reactions: Array<{ value: ReactionKind; label: string; emoji: string }> = [
  { value: 'like', label: 'Thích', emoji: '👍' }, { value: 'love', label: 'Yêu thích', emoji: '❤️' }, { value: 'celebrate', label: 'Chúc mừng', emoji: '🎉' },
  { value: 'support', label: 'Ủng hộ', emoji: '🤝' }, { value: 'insightful', label: 'Hữu ích', emoji: '💡' },
]
export const reactionOf = (kind: ReactionKind | null) => reactions.find((item) => item.value === kind)
