import {createContext,useContext} from 'react';

export type Account={username:string;role:'admin'|'reader'};
export const AccountContext=createContext<Account>({username:'admin',role:'admin'});
export const useAccount=()=>useContext(AccountContext);
export const useAdmin=()=>useAccount().role==='admin';
