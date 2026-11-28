import { supabase } from './supabase';
import { createClient } from '@supabase/supabase-js';

// Use supabase client or admin client if service role key exists
const serviceRoleKey = import.meta.env.VITE_SUPABASE_SERVICE_ROLE_KEY || import.meta.env.SUPABASE_SERVICE_ROLE_KEY;
const supabaseAdmin = serviceRoleKey
  ? createClient(
      import.meta.env.VITE_SUPABASE_URL || "https://nujhoozgkgidpitqvqzm.supabase.co",
      serviceRoleKey,
      {
        auth: {
          autoRefreshToken: false,
          persistSession: false
        }
      }
    )
  : supabase;

export type OrderStatus = 'pending' | 'preparing' | 'ready' | 'completed' | 'cancelled';

export interface OrderItem {
  name: string;
  quantity: number;
  price: number;
}

export interface Order {
  id: string;
  user_id: string;
  items: OrderItem[];
  total: number;
  status: OrderStatus;
  stall_name: string;
  payment_method: string;
  created_at: string;
  updated_at: string;
}

// Map of outlet IDs to their exact names in the database
const outletNames = {
  'infinity-kitchen': 'Infinity Kitchen',
  'Infinity Kitchen': 'Infinity Kitchen',
  'kathi-junction': 'Infinity Kitchen',
  'Kathi Junction': 'Infinity Kitchen',
  'southern': 'Southern',
  'Southern': 'Southern',
  'snapeats': 'SnapEats',
  'SnapEats': 'SnapEats',
  'dominos': 'Dominos',
  'Dominos': 'Dominos'
};

export const createOrder = async (order: Omit<Order, 'id' | 'created_at' | 'updated_at'>) => {
  try {
    console.log('Attempting to create order:', order);
    
    // Validate required fields
    if (!order.user_id) throw new Error('User ID is required');
    if (!order.items || order.items.length === 0) throw new Error('Order must contain at least one item');
    if (!order.stall_name) throw new Error('Stall name is required');
    if (!order.payment_method) throw new Error('Payment method is required');
    
    // Get current user
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError) throw new Error('Authentication error: ' + userError.message);
    if (!user) throw new Error('No authenticated user found');
    
    // Verify user is a student
    if (user.user_metadata?.role !== 'student') {
      throw new Error('Only students can create orders');
    }
    
    // Ensure user profile exists using service role client
    const { data: profiles, error: profileError } = await supabaseAdmin
      .from('user_profiles')
      .select('*')
      .eq('id', user.id);
      
    if (profileError) {
      throw new Error('Error checking user profile: ' + profileError.message);
    }
    
    if (!profiles || profiles.length === 0) {
      // Create user profile if it doesn't exist using service role client
      const { error: createProfileError } = await supabaseAdmin
        .from('user_profiles')
        .insert({
          id: user.id,
          name: user.user_metadata?.name || user.email,
          role: 'student'
        });
        
      if (createProfileError) {
        throw new Error('Error creating user profile: ' + createProfileError.message);
      }
    }

    // Get the correct outlet name from the map
    const correctStallName = outletNames[order.stall_name as keyof typeof outletNames];
    if (!correctStallName) {
      throw new Error('Invalid stall name. Please select a valid outlet.');
    }
    
    // Create the order with the correct stall name
    const { data, error } = await supabase
      .from('orders')
      .insert([
        {
          user_id: order.user_id,
          items: order.items,
          total: order.total,
          status: order.status || 'pending',
          stall_name: correctStallName,
          payment_method: order.payment_method
        }
      ])
      .select()
      .single();

    if (error) {
      console.error('Error creating order:', error);
      throw new Error(error.message || 'Failed to create order');
    }

    if (!data) {
      throw new Error('No data returned after creating order');
    }

    console.log('Order created successfully:', data);
    return data;
  } catch (error) {
    console.error('Error in createOrder:', error);
    throw error;
  }
};

export const getUserOrders = async (userId: string) => {
  try {
    // Get the current user
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError) throw userError;
    if (!user) throw new Error('No authenticated user found');

    // Get user profile to check role and stall assignment (use maybeSingle so missing row doesn't throw)
    const { data: userProfile } = await supabase
      .from('user_profiles')
      .select('*')
      .eq('id', user.id)
      .maybeSingle();

    const role = userProfile?.role || user.user_metadata?.role || 'student';
    const isStaff = role === 'staff';
    const rawStallName = userProfile?.stall_name || user.user_metadata?.stallName || user.user_metadata?.stall_name;

    // Normalize stall name using outletNames mapping
    const normalizedStallName = rawStallName ? (outletNames[rawStallName as keyof typeof outletNames] || rawStallName) : null;

    // If profile didn't exist in user_profiles, create it in background so it's recorded
    if (!userProfile) {
      supabase
        .from('user_profiles')
        .upsert({
          id: user.id,
          name: user.user_metadata?.name || user.email || 'User',
          role: role,
          stall_name: normalizedStallName || rawStallName || null
        })
        .then(() => {})
        .catch(err => console.warn('Background profile sync:', err));
    }

    console.log('Fetching orders for:', {
      userId,
      isStaff,
      role,
      userProfile,
      rawStallName,
      normalizedStallName,
      metadata: user.user_metadata
    });

    let query = supabase
      .from('orders')
      .select('*')
      .order('created_at', { ascending: false });

    if (isStaff) {
      // Staff views orders for their stall (or all orders if no stall assigned)
      if (normalizedStallName && rawStallName && normalizedStallName !== rawStallName) {
        query = query.or(`stall_name.eq."${normalizedStallName}",stall_name.eq."${rawStallName}"`);
      } else if (normalizedStallName) {
        query = query.eq('stall_name', normalizedStallName);
      }
    } else {
      // Students view their own orders
      query = query.eq('user_id', userId);
    }

    const { data, error } = await query;

    if (error) {
      console.error('Error fetching orders:', error);
      throw error;
    }

    console.log('Orders fetched successfully:', data);
    return data || [];
  } catch (error) {
    console.error('Error getting user orders:', error);
    throw error;
  }
};

export const updateOrderStatus = async (orderId: string, status: OrderStatus) => {
  try {
    console.log('Starting order status update process...', { orderId, status });

    // Step 1: Get the current user
    const { data: userData, error: userError } = await supabase.auth.getUser();
    if (userError) {
      console.error('Authentication error:', userError);
      throw new Error(`Authentication failed: ${userError.message}`);
    }

    if (!userData.user) {
      console.error('No user found');
      throw new Error('No authenticated user found');
    }

    // Step 2: Update the order status
    const { data: updatedOrder, error: updateError } = await supabase
      .from('orders')
      .update({ 
        status,
        updated_at: new Date().toISOString()
      })
      .eq('id', orderId)
      .select()
      .single();

    if (updateError) {
      console.error('Error updating order status:', updateError);
      throw new Error(`Failed to update order status: ${updateError.message}`);
    }

    if (!updatedOrder) {
      console.error('No data returned after update');
      throw new Error('Failed to update order status: No data returned');
    }

    console.log('Order status updated successfully:', updatedOrder);
    return updatedOrder;
  } catch (error) {
    console.error('Error in updateOrderStatus:', error);
    throw error instanceof Error ? error : new Error('Unknown error occurred');
  }
}; 