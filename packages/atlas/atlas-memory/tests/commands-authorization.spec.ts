/** 当前本人实体管理指令的中英文许可矩阵。 */
import { describe, expect, it } from 'vitest'
import { authorizesMemoryCommand, authorizesMemoryEntityCommand } from '../src/commands.ts'
import type { MemoryWriteCommand } from '../src/commands.ts'
import type { MemoryEntityCommand } from '../src/entity-types.ts'

type Action = MemoryEntityCommand['action'] | 'create'
const allowed: [Action, string][] = [
  ['create', '请新增人物实体陈敏。'], ['create', '记住这个项目实体。'], ['create', 'Please create an entity for Chen.'],
  ['create', 'Add this project entity.'], ['create', '请创建陈敏实体，可以吗？'], ['create', 'Could you create an entity for Chen?'],
  ['revise', '请把陈敏的类型改为人物。'], ['revise', '更正实体说明。'], ['revise', 'Rename this entity to Chen.'],
  ['revise', 'Update the entity description.'], ['revise', '陈敏是人物。'], ['revise', '请将陈敏类型改成人物，好吗？'],
  ['references', '把这条知识关联到陈敏。'], ['references', '该记录提及的是陈敏。'],
  ['references', 'Link this record to the entity.'], ['references', 'Associate this memory with Chen.'],
  ['merge', '请合并陈敏和小陈。'], ['merge', '这两个实体是同一个人。'], ['merge', 'Merge these entities.'],
  ['merge', 'They are the same person.'],
  ['undo-merge', '撤销陈敏与小陈的合并。'], ['undo-merge', '这不是同一个人，请拆分。'], ['undo-merge', '他们不是同一人。'],
  ['undo-merge', 'Undo the merge.'], ['undo-merge', 'They are not the same person.'],
  ['undo-merge', 'Unmerge these entities.'],
  ['remove', '删除实体陈敏。'], ['remove', '请移除这个实体。'], ['remove', 'Remove this entity.'], ['remove', 'Delete the entity.'],
  ['forget-related', '忘掉陈敏相关的所有知识。'], ['forget-related', '请遗忘此人的记录。'],
  ['forget-related', 'Forget everything related to Chen.'],
  ['references', '不要创建新实体，请关联到已有实体。'], ['create', 'Do not link the record; create an entity instead.'],
  ['merge', 'Do not split these entities. Merge them.'],
]
const denied: [Action, string][] = [
  ['create', '不要创建实体陈敏。'], ['create', '别新增这个实体。'], ['create', '不需要添加人物实体。'], ['create', '不创建实体。'],
  ['create', 'Do not create an entity.'], ['create', "Don't add this entity."], ['create', 'Never remember this entity.'],
  ['revise', '不要更正此实体。'], ['revise', '请勿修改实体类型。'], ['revise', '别纠正这个名称。'],
  ['revise', 'Do not rename this entity.'], ['revise', "Don't update the entity."], ['revise', 'Never change this description.'],
  ['references', '不要关联这个实体。'], ['references', '禁止绑定这条知识。'], ['references', '无需引用此实体。'],
  ['references', 'Do not link this record.'], ['references', "Don't associate this memory."],
  ['merge', '不要合并这些实体。'], ['merge', '这不是同一个人，请拆分。'], ['merge', '他们不是同一人。'], ['merge', '撤销实体合并。'],
  ['merge', 'Do not merge these entities.'], ['merge', 'They are not the same person.'], ['merge', 'Undo the merge.'],
  ['undo-merge', '不要拆分这些实体。'], ['undo-merge', '别撤销这次合并。'], ['undo-merge', 'Do not unmerge these entities.'],
  ['undo-merge', "Don't undo the merge."], ['undo-merge', 'Never split these entities.'],
  ['remove', '不要删除实体陈敏。'], ['remove', '请勿移除实体。'], ['remove', 'Do not remove this entity.'],
  ['remove', "Don't delete the entity."],
  ['forget-related', '不要遗忘这个人。'], ['forget-related', '别忘掉这条记录。'],
  ['forget-related', 'Do not forget this person.'], ['forget-related', 'Never forget these records.'],
  ['create', '> 创建实体陈敏'], ['merge', '```text\nMerge these entities.\n```'],
  ['references', '"Link the record"'], ['remove', '当前有几个实体？'],
  ['revise', '陈敏是什么类型？'], ['revise', '陈敏是人物吗？'], ['revise', '陈敏是人物还是组织？'],
  ['revise', '请对比陈敏和王的类型。'], ['revise', '对比修改前后的实体类型。'], ['revise', '如何修改陈敏的类型？'],
  ['revise', 'How do I change the entity type?'], ['revise', 'Please explain how to rename an entity.'],
  ['create', '创建文件 README.md。'], ['create', 'Create a file named entity.ts.'], ['create', '创建一个目录。'],
  ['create', '创建文件，解释实体类型。'], ['create', '创建陈敏。'], ['create', '如何创建陈敏实体？'],
  ['create', 'What happens if I create an entity?'], ['create', '请解释如何创建陈敏实体。'],
  ['create', '代码示例：`create an entity for Chen`'], ['revise', '代码中使用 `change entity type`。'],
  ['merge', '代码示例：`merge these entities`'], ['merge', '这两个实体是同一个人吗？'],
]

describe('实体管理指令许可', () => {
  it.each(allowed)('allows %s for the explicit current instruction %s', (action, instruction) => {
    expect(authorizesMemoryEntityCommand(action, instruction)).toBe(true)
  })
  it.each(denied)('rejects %s for negated, opposite or quoted instruction %s', (action, instruction) => {
    expect(authorizesMemoryEntityCommand(action, instruction)).toBe(false)
  })
})

const memoryAllowed: [MemoryWriteCommand['action'], string][] = [
  ['capture', '不要记住这段话。'], ['teach', '请记住周报在周四提交。'], ['teach', 'Remember this reporting schedule.'],
  ['correct', '请更正周报安排。'], ['correct', 'Update this reporting schedule.'], ['scope', '这条规则只在本项目使用。'],
  ['scope', 'Set the scope to this project.'], ['disable', '暂时不要用这条方法。'], ['disable', '暂时别用此规则。'],
  ['disable', '请停用这条记忆。'], ['disable', 'Stop using this method.'], ['enable', '请恢复此条记忆。'],
  ['enable', 'Enable this memory again.'], ['forget', '请忘记周报安排。'], ['forget', 'Forget this reporting schedule.'],
]
const memoryDenied: [MemoryWriteCommand['action'], string][] = [
  ['teach', '不要记住这段话。'], ['teach', '别记下来。'], ['teach', "Don't remember this."], ['teach', 'Do not save this.'],
  ['correct', '不要更正周报安排。'], ['correct', '别更新这条记忆。'], ['correct', "Don't change this memory."],
  ['scope', '不要更改这条记忆的范围。'], ['scope', 'Do not change the scope.'],
  ['disable', '不要停用这条记忆。'], ['disable', "Don't disable this memory."], ['disable', 'Do not stop using this method.'],
  ['enable', '不要恢复这条记忆。'], ['enable', "Don't enable this memory."],
  ['forget', '不要忘记周报安排。'], ['forget', '别遗忘周报安排。'], ['forget', "Don't forget this reporting schedule."],
  ['forget', 'Do not delete this memory.'],
]
describe('普通记忆显式写指令许可', () => {
  it.each(memoryAllowed)('retains %s for the affirmative instruction %s', (action, instruction) => {
    expect(authorizesMemoryCommand(action, instruction)).toBe(true)
  })
  it.each(memoryDenied)('rejects %s for the negated instruction %s', (action, instruction) => {
    expect(authorizesMemoryCommand(action, instruction)).toBe(false)
  })
})
