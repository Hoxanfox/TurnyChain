import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type { StaffCall } from '../api/staffCallsAPI';

interface StaffCallsState {
  pending: StaffCall[];
}

const initialState: StaffCallsState = { pending: [] };

const staffCallsSlice = createSlice({
  name: 'staffCalls',
  initialState,
  reducers: {
    setPendingCalls(state, action: PayloadAction<StaffCall[]>) {
      state.pending = action.payload;
    },
    upsertCall(state, action: PayloadAction<StaffCall>) {
      const idx = state.pending.findIndex((c) => c.id === action.payload.id);
      if (idx >= 0) {
        state.pending[idx] = action.payload;
      } else {
        state.pending.unshift(action.payload);
      }
    },
    removeCall(state, action: PayloadAction<string>) {
      state.pending = state.pending.filter((c) => c.id !== action.payload);
    },
    clearCalls(state) {
      state.pending = [];
    },
  },
});

export const { setPendingCalls, upsertCall, removeCall, clearCalls } = staffCallsSlice.actions;
export default staffCallsSlice.reducer;
