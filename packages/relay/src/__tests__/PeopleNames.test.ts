import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { WebSocket } from 'ws'
import { closeDb, getDb, initDb } from '../db'
import { PeopleNames } from '../PeopleNames'

describe('PeopleNames', () => {
  const as = (user: string) => {
    const names = new PeopleNames({ userOf: () => user })
    return [names.holderLabel({} as WebSocket), names.personName({} as WebSocket)]
  }
  beforeAll(() => {
    initDb(':memory:')
    const add = getDb().prepare("INSERT INTO users (id, email, role, password_hash, display_name) VALUES (?, ?, 'Admin', 'x', ?)")
    add.run(1, 'ann@test.local', 'Ann')
    add.run(2, 'bo@test.local', null)
  })
  afterAll(() => { closeDb() })

  it('labels a holder by email, and calls a person by their display name or the start of that email', () => {
    expect(as('1')).toEqual(['ann@test.local', 'Ann'])
    expect(as('2')).toEqual(['bo@test.local', 'bo'])
  })

  it('says local for a client with no credential, and unknown for a user it cannot find', () => {
    expect(as('anon')).toEqual(['local', 'local'])
    expect(as('99')).toEqual(['unknown', 'unknown'])
  })

  // A name is never worth refusing a join for.
  it('says unknown when the database does not answer', () => {
    closeDb()
    expect(as('1')).toEqual(['unknown', 'unknown'])
    initDb(':memory:')
  })
})
