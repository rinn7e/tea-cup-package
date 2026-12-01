/* MIT License

Copyright (c) 2026 Moremi Vannak

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE. */
import type * as RD from '@devexperts/remote-data-ts'
import * as t from 'io-ts'
import * as tt from 'io-ts-types'

// io-ts Json instances for RemoteData
// They live in a module of their own: `RemoteProgressJson` is built when the
// module loads, and a bundler keeps io-ts for it in every app that loads the
// module, even when the codec is not used.
export const RemoteProgressJson = t.type({
  loaded: t.number,
  total: tt.option(t.number),
})

export const RemoteDataJson = <A>(
  aJson: t.Type<A>,
): t.Type<RD.RemoteData<string, A>> =>
  t.union([
    t.type({
      _tag: t.keyof({ RemoteInitial: null }),
    }) as t.Type<RD.RemoteInitial>,
    t.type({
      _tag: t.keyof({ RemotePending: null }),
      progress: tt.option(RemoteProgressJson),
    }) as t.Type<RD.RemotePending>,
    t.type({
      _tag: t.keyof({ RemoteFailure: null }),
      error: t.string,
    }) as t.Type<RD.RemoteFailure<string>>,
    t.type({ _tag: t.keyof({ RemoteSuccess: null }), value: aJson }) as t.Type<
      RD.RemoteSuccess<A>
    >,
  ])
